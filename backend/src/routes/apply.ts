import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { CandidateProfile } from '../lib/candidate.js';
import { TEST_FORM_FIELDS, planFill, testFormHtml, type FieldDescriptor } from '../lib/formfill.js';
import { applyChanges, renderLines, type Change, type ResumeDoc } from '../lib/tailor.js';
import { buildPdf } from '../lib/pdf.js';
import { browserEnabled, runTestForm } from '../services/browser.js';
import { audit } from '../services/autopilot.js';
import type { ScreeningAnswer as ScreeningItem } from '../lib/screening.js';

// The controlled test form is public and static: it holds no user data and stores nothing.
export const publicApply = Router();
publicApply.get('/test-form', (_req, res) => { res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'"); res.type('html').send(testFormHtml()); });
publicApply.post('/test-form/submit', (_req, res) => { res.type('html').send('<!doctype html><title>Received</title><h1>Application received</h1><p>This was HireMap\'s controlled test form. Nothing was stored or sent to an employer.</p>'); });

const router = Router();
router.use(authenticate);

const FieldSchema: z.ZodType<FieldDescriptor> = z.object({
  id: z.string().max(60), selector: z.string().max(200), label: z.string().max(300), name: z.string().max(100).optional(),
  type: z.enum(['text', 'email', 'tel', 'url', 'number', 'textarea', 'select', 'file', 'checkbox', 'radio', 'password', 'other']),
  required: z.boolean(), options: z.array(z.string().max(100)).max(100).optional(),
});

async function load(req: AuthRequest, draftId: string) {
  const uid = req.user!.id;
  const draft = await prisma.applicationDraft.findFirst({ where: { id: draftId, userId: uid } });
  if (!draft) throw new AppError('Draft not found', 404);
  const [cp, user, rv] = await Promise.all([
    prisma.candidateProfile.findUnique({ where: { userId: uid } }), prisma.user.findUniqueOrThrow({ where: { id: uid }, select: { name: true, email: true } }),
    draft.resumeVersionId ? prisma.resumeVersion.findFirst({ where: { id: draft.resumeVersionId, userId: uid } }) : null,
  ]);
  if (!cp?.confirmedAt) throw new AppError('Confirm your candidate profile first', 409);
  return { draft, user, profile: CandidateProfile.parse(cp.data), rv };
}
const planFor = (d: Awaited<ReturnType<typeof load>>, fields: FieldDescriptor[], page?: { text?: string; hasCaptcha?: boolean }) => planFill({
  fields, page, who: d.user, profile: d.profile, screening: d.draft.screening as unknown as ScreeningItem[], coverLetter: d.draft.coverLetter,
  resumeFile: d.rv ? `resume-${d.rv.id.slice(0, 8)}.pdf` : null,
});

// POST /api/apply/plan  { draftId, fields? }  — preview only; fills nothing. Defaults to the controlled test form's fields.
router.post('/plan', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ draftId: z.string().uuid(), fields: z.array(FieldSchema).max(80).optional(), page: z.object({ text: z.string().max(5000).optional(), hasCaptcha: z.boolean().optional() }).optional() }).parse(req.body);
    const d = await load(req, b.draftId);
    const plan = planFor(d, b.fields ?? TEST_FORM_FIELDS, b.page);
    await audit(req.user!.id, 'application.fill.planned', { draftId: d.draft.id, actions: plan.actions.length, missing: plan.missing.length });
    res.json({ plan, draftStatus: d.draft.status, target: b.fields ? 'custom fields' : 'controlled test form' });
  } catch (e) { next(e); }
});

// POST /api/apply/run  { draftId, confirmSubmit? } — fills the CONTROLLED TEST FORM in a headless browser. Needs an approved package.
router.post('/run', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ draftId: z.string().uuid(), confirmSubmit: z.boolean().default(false) }).parse(req.body);
    if (!browserEnabled()) throw new AppError('Browser automation is off on this server (set ENABLE_BROWSER_AUTOMATION=true and install Playwright).', 501);
    const d = await load(req, b.draftId);
    if (d.draft.status !== 'APPROVED') throw new AppError('Approve the application package first. Form filling only runs on approved packages.', 409);
    if (!d.rv) throw new AppError('No resume version on this package', 409);
    const plan = planFor(d, TEST_FORM_FIELDS);
    const doc = applyChanges(d.rv.doc as unknown as ResumeDoc, d.rv.changes as unknown as Change[]);
    const base = process.env['PUBLIC_API_URL'] ?? `http://localhost:${process.env['PORT'] ?? 5000}`;
    const result = await runTestForm(`${base}/api/apply/test-form`, plan, buildPdf(renderLines(doc)), b.confirmSubmit);
    await audit(req.user!.id, 'application.fill.run', { draftId: d.draft.id, filled: result.filled.length, failed: result.failed.length, submit: result.submit, target: 'test-form' });
    res.json({ plan, result, note: 'This used the controlled test form. No application was sent to any employer, and your application status was not changed.' });
  } catch (e) { next(e); }
});

export default router;
