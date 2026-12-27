import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { CandidateProfile } from '../lib/candidate.js';
import { jobToFacts } from '../lib/eligibility.js';
import { applyChanges, buildBaseDoc, corpusOf, proposeDeterministic, proposeRewrites, renderLines, warnOnEdit, verifyAgainstCorpus, type Change, type ResumeDoc } from '../lib/tailor.js';
import { buildPdf } from '../lib/pdf.js';
import { TaskBudget } from '../services/llm.js';
import { aiCoverLetter, aiRewriter, aiScreening } from '../services/prepare.js';
import { audit } from '../services/autopilot.js';
import { track } from '../services/analytics.js';
import { answerFromProfile, type ScreeningAnswer } from '../lib/screening.js';

const router = Router();
router.use(authenticate);
const uid = (r: AuthRequest) => r.user!.id;
const pid = (r: AuthRequest, k = 'id') => String(r.params[k]);
const MAX_VERSIONS = 50;
const JOB_SELECT = { id: true, title: true, company: true, description: true, location: true, workMode: true, employmentType: true, roleFamily: true, seniority: true, experienceMinYears: true, graduationYears: true, degreeRequirement: true, requiredSkills: true, preferredSkills: true, applyUrl: true, sourceUrl: true } as const;
const visibleJob = (r: AuthRequest, jobId: string) => ({ id: jobId, OR: [{ source: { not: 'MANUAL' } }, { createdById: uid(r) }] });

async function confirmedProfile(userId: string) {
  const row = await prisma.candidateProfile.findUnique({ where: { userId } });
  if (!row) throw new AppError('Create your candidate profile first.', 409);
  if (!row.confirmedAt) throw new AppError('Confirm your candidate profile before preparing applications, so nothing unreviewed is used.', 409);
  return { row, profile: CandidateProfile.parse(row.data) };
}
async function taskBudget(userId: string) {
  const cfg = await prisma.aIConfig.findUnique({ where: { userId }, select: { maxCallsPerTask: true } });
  return new TaskBudget(cfg?.maxCallsPerTask ?? 6);
}
async function owned(r: AuthRequest) {
  const v = await prisma.resumeVersion.findFirst({ where: { id: pid(r), userId: uid(r) } });
  if (!v) throw new AppError('Resume version not found', 404);
  return v;
}
const view = (v: { id: string; label: string; jobId: string | null; doc: unknown; changes: unknown; usedAi: boolean; model: string | null; createdAt: Date }) => {
  const base = v.doc as ResumeDoc, changes = v.changes as Change[];
  return { id: v.id, label: v.label, jobId: v.jobId, usedAi: v.usedAi, model: v.model, createdAt: v.createdAt, base, changes, rendered: applyChanges(base, changes) };
};

// ── Resume versions ───────────────────────────────────────────
router.post('/resume-versions', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ jobId: z.string().uuid(), useAi: z.boolean().default(false) }).parse(req.body);
    const [{ row, profile }, job, user] = await Promise.all([
      confirmedProfile(uid(req)), prisma.job.findFirst({ where: visibleJob(req, b.jobId), select: JOB_SELECT }),
      prisma.user.findUniqueOrThrow({ where: { id: uid(req) }, select: { name: true, email: true } }),
    ]);
    if (!job) throw new AppError('Job not found', 404);
    if ((await prisma.resumeVersion.count({ where: { userId: uid(req) } })) >= MAX_VERSIONS) throw new AppError(`Limit of ${MAX_VERSIONS} resume versions reached. Delete some first.`, 409);

    const facts = jobToFacts(job);
    const base = buildBaseDoc(profile, user);
    let changes = proposeDeterministic(base, profile, facts);
    let aiNote: string | null = null, rejected: { id: string; reason: string }[] = [], model: string | null = null;
    if (b.useAi) {
      try {
        const r = await proposeRewrites(base, facts, aiRewriter(uid(req), facts, await taskBudget(uid(req))));
        changes = [...changes, ...r.changes]; rejected = r.rejected;
        model = (await prisma.aIConfig.findUnique({ where: { userId: uid(req) }, select: { model: true } }))?.model ?? null;
      } catch (e) { aiNote = e instanceof Error ? e.message : 'AI step failed'; } // deterministic changes still stand
    }
    const v = await prisma.resumeVersion.create({
      data: { userId: uid(req), jobId: job.id, label: `${job.company} — ${job.title}`.slice(0, 160), baseResumeId: row.sourceResumeId, profileVersion: row.version, doc: base as never, changes: changes as never, usedAi: b.useAi && !aiNote, model },
    });
    track(uid(req), 'resume_version_created', { jobId: job.id });
    await audit(uid(req), 'resume.version.created', { versionId: v.id, jobId: job.id, changes: changes.length, ai: b.useAi, rejectedRewrites: rejected.length });
    res.status(201).json({ ...view(v), aiNote, rejectedRewrites: rejected });
  } catch (e) { next(e); }
});

router.get('/resume-versions', async (req: AuthRequest, res: Response, next) => {
  try {
    const jobId = typeof req.query['jobId'] === 'string' ? req.query['jobId'] : undefined;
    const rows = await prisma.resumeVersion.findMany({ where: { userId: uid(req), ...(jobId && { jobId }) }, orderBy: { createdAt: 'desc' }, take: 50 });
    res.json(rows.map((v) => { const c = v.changes as unknown as Change[]; return { id: v.id, label: v.label, jobId: v.jobId, usedAi: v.usedAi, createdAt: v.createdAt, changes: c.length, pending: c.filter((x) => x.status === 'PENDING').length }; }));
  } catch (e) { next(e); }
});

router.get('/resume-versions/:id', async (req: AuthRequest, res: Response, next) => { try { res.json(view(await owned(req))); } catch (e) { next(e); } });

router.patch('/resume-versions/:id/changes/:changeId', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ status: z.enum(['APPROVED', 'REJECTED', 'EDITED', 'PENDING']), editedText: z.string().trim().min(1).max(2000).optional() }).parse(req.body);
    const v = await owned(req);
    const changes = v.changes as unknown as Change[];
    const c = changes.find((x) => x.id === pid(req, 'changeId'));
    if (!c) throw new AppError('Change not found', 404);
    if (b.status === 'EDITED') {
      if (!b.editedText) throw new AppError('Provide the edited text', 400);
      if (c.kind !== 'REWRITE' && c.kind !== 'SUMMARY') throw new AppError('Only rewrites and the summary can be edited', 400);
      const row = await prisma.candidateProfile.findUnique({ where: { userId: uid(req) } });
      c.editedText = b.editedText;
      c.warnings = row ? warnOnEdit(c, b.editedText, corpusOf(CandidateProfile.parse(row.data))) : [];
    }
    c.status = b.status;
    if (b.status !== 'PENDING') track(uid(req), 'change_decided', { jobId: v.jobId ?? undefined, status: b.status });
    const saved = await prisma.resumeVersion.update({ where: { id: v.id }, data: { changes: changes as never } });
    res.json(view(saved));
  } catch (e) { next(e); }
});

router.post('/resume-versions/:id/changes', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ status: z.enum(['APPROVED', 'REJECTED']) }).parse(req.body); // applies to PENDING changes only
    const v = await owned(req);
    const changes = (v.changes as unknown as Change[]).map((c) => (c.status === 'PENDING' ? { ...c, status: b.status } : c));
    res.json(view(await prisma.resumeVersion.update({ where: { id: v.id }, data: { changes: changes as never } })));
  } catch (e) { next(e); }
});

router.get('/resume-versions/:id/pdf', async (req: AuthRequest, res: Response, next) => {
  try {
    const v = view(await owned(req));
    const pdf = buildPdf(renderLines(v.rendered));
    await audit(uid(req), 'resume.version.downloaded', { versionId: v.id });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="resume-${v.id.slice(0, 8)}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  } catch (e) { next(e); }
});

router.delete('/resume-versions/:id', async (req: AuthRequest, res: Response, next) => {
  try { const v = await owned(req); await prisma.resumeVersion.delete({ where: { id: v.id } }); res.json({ ok: true }); } catch (e) { next(e); }
});

// ── Application drafts (cover letter + screening answers) ─────
router.get('/drafts', async (req: AuthRequest, res: Response, next) => {
  try {
    const jobId = typeof req.query['jobId'] === 'string' ? req.query['jobId'] : undefined;
    res.json(await prisma.applicationDraft.findMany({ where: { userId: uid(req), ...(jobId && { jobId }) }, orderBy: { updatedAt: 'desc' }, take: 50 }));
  } catch (e) { next(e); }
});

router.post('/drafts', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({
      jobId: z.string().uuid(), resumeVersionId: z.string().uuid().optional(), useAi: z.boolean().default(false), coverLetter: z.boolean().default(false),
      questions: z.array(z.string().trim().min(3).max(600)).max(15).default([]),
    }).parse(req.body);
    const { profile } = await confirmedProfile(uid(req));
    const [job, existing, rv] = await Promise.all([
      prisma.job.findFirst({ where: visibleJob(req, b.jobId), select: JOB_SELECT }),
      prisma.applicationDraft.findUnique({ where: { userId_jobId: { userId: uid(req), jobId: b.jobId } } }),
      b.resumeVersionId ? prisma.resumeVersion.findFirst({ where: { id: b.resumeVersionId, userId: uid(req) }, select: { id: true } }) : null,
    ]);
    if (!job) throw new AppError('Job not found', 404);
    if (b.resumeVersionId && !rv) throw new AppError('Resume version not found', 404);
    if (existing?.status === 'APPROVED') throw new AppError('A package for this job is already approved. It is not overwritten.', 409);
    if (b.coverLetter && !b.useAi) throw new AppError('Cover letters need an AI provider. Turn on "Use my AI provider" or write one yourself.', 409);

    const facts = jobToFacts(job);
    const task = await taskBudget(uid(req));
    const warnings: string[] = [];
    let screening: ScreeningAnswer[] = [], coverLetter: string | null = existing?.coverLetter ?? null;
    if (b.questions.length) {
      if (b.useAi) {
        try { screening = await aiScreening(uid(req), b.questions, profile, facts, task); }
        catch (e) { warnings.push(`AI answers unavailable: ${e instanceof Error ? e.message : 'failed'}`); }
      }
      if (!screening.length) screening = b.questions.map((q) => { const a = answerFromProfile(q, profile); return a ? { question: q, answer: a.answer, source: 'PROFILE' as const, evidence: a.evidence, needsUserInput: false, warnings: [] } : { question: q, answer: null, source: 'NONE' as const, evidence: [], needsUserInput: true, warnings: ['Write this answer yourself.'] }; });
    }
    if (b.coverLetter) {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: uid(req) }, select: { name: true } });
      const r = await aiCoverLetter(uid(req), profile, user.name, facts, task);
      coverLetter = r.text;
    }
    const data = { resumeVersionId: b.resumeVersionId ?? existing?.resumeVersionId ?? null, coverLetter, screening: (b.questions.length ? screening : (existing?.screening ?? [])) as never, status: 'DRAFT', approvedAt: null };
    const draft = await prisma.applicationDraft.upsert({ where: { userId_jobId: { userId: uid(req), jobId: b.jobId } }, create: { userId: uid(req), jobId: b.jobId, ...data }, update: data });
    track(uid(req), 'application_prepared', { jobId: b.jobId });
    await audit(uid(req), 'application.draft.saved', { draftId: draft.id, jobId: b.jobId, ai: b.useAi });
    res.status(201).json({ draft, warnings });
  } catch (e) { next(e); }
});

router.patch('/drafts/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ coverLetter: z.string().max(4000).nullable().optional(), answers: z.array(z.object({ index: z.number().int().min(0).max(14), answer: z.string().trim().max(2000) })).max(15).optional(), resumeVersionId: z.string().uuid().nullable().optional() }).parse(req.body);
    const d = await prisma.applicationDraft.findFirst({ where: { id: pid(req), userId: uid(req) } });
    if (!d) throw new AppError('Draft not found', 404);
    if (d.status === 'APPROVED') throw new AppError('Approved packages are locked. Create a new draft by rejecting this one first.', 409);
    if (b.resumeVersionId && !(await prisma.resumeVersion.findFirst({ where: { id: b.resumeVersionId, userId: uid(req) }, select: { id: true } }))) throw new AppError('Resume version not found', 404);
    const screening = d.screening as unknown as ScreeningAnswer[];
    const row = await prisma.candidateProfile.findUnique({ where: { userId: uid(req) } });
    const corpus = row ? corpusOf(CandidateProfile.parse(row.data)) : '';
    for (const a of b.answers ?? []) {
      const s = screening[a.index]; if (!s) throw new AppError(`No question at index ${a.index}`, 400);
      s.answer = a.answer || null; s.source = a.answer ? 'USER' : 'NONE'; s.needsUserInput = !a.answer;
      s.warnings = a.answer ? verifyAgainstCorpus(a.answer, corpus).violations.map((x) => `Not supported by your profile: ${x}`) : ['Write this answer yourself.'];
    }
    const out = await prisma.applicationDraft.update({ where: { id: d.id }, data: { ...(b.coverLetter !== undefined && { coverLetter: b.coverLetter }), ...(b.resumeVersionId !== undefined && { resumeVersionId: b.resumeVersionId }), screening: screening as never } });
    res.json(out);
  } catch (e) { next(e); }
});

// Approval means the USER approved this package. HireMap does not submit anything; the application stays READY_TO_APPLY.
router.post('/drafts/:id/approve', async (req: AuthRequest, res: Response, next) => {
  try {
    const d = await prisma.applicationDraft.findFirst({ where: { id: pid(req), userId: uid(req) }, include: { job: { select: { applyUrl: true, sourceUrl: true } } } });
    if (!d) throw new AppError('Draft not found', 404);
    if (d.status === 'APPROVED') throw new AppError('Already approved', 409);
    if (!d.resumeVersionId) throw new AppError('Choose a resume version first', 409);
    const open = (d.screening as unknown as ScreeningAnswer[]).filter((s) => s.needsUserInput || !s.answer?.trim());
    if (open.length) throw new AppError(`${open.length} screening question(s) still need your answer`, 409);
    const rv = await prisma.resumeVersion.findFirst({ where: { id: d.resumeVersionId, userId: uid(req) } });
    const pending = ((rv?.changes ?? []) as unknown as Change[]).filter((c) => c.status === 'PENDING').length;
    if (pending) throw new AppError(`${pending} proposed resume change(s) are still undecided. Approve or reject each one (undecided changes are not applied).`, 409);

    const FROM = ['DISCOVERED', 'SAVED', 'PREPARING', 'AWAITING_INFORMATION', 'AWAITING_APPROVAL'];
    const [draft, app] = await prisma.$transaction(async (tx) => {
      const draft = await tx.applicationDraft.update({ where: { id: d.id }, data: { status: 'APPROVED', approvedAt: new Date() } });
      const cur = await tx.application.findUnique({ where: { userId_jobId: { userId: uid(req), jobId: d.jobId } } });
      const note = `Package approved ${new Date().toISOString().slice(0, 10)} (resume version ${d.resumeVersionId!.slice(0, 8)}). Not submitted by HireMap.`;
      const app = cur
        ? FROM.includes(cur.status) ? await tx.application.update({ where: { id: cur.id }, data: { status: 'READY_TO_APPLY', notes: [cur.notes, note].filter(Boolean).join('\n') } }) : cur
        : await tx.application.create({ data: { userId: uid(req), jobId: d.jobId, status: 'READY_TO_APPLY', notes: note } });
      return [draft, app] as const;
    });
    track(uid(req), 'application_approved', { jobId: d.jobId });
    await audit(uid(req), 'application.package.approved', { draftId: d.id, jobId: d.jobId, applicationId: app.id });
    res.json({ draft, application: app, applyAt: d.job.applyUrl ?? d.job.sourceUrl, note: 'HireMap has not submitted anything. Apply on the original posting.' });
  } catch (e) { next(e); }
});

router.post('/drafts/:id/reject', async (req: AuthRequest, res: Response, next) => {
  try {
    const d = await prisma.applicationDraft.findFirst({ where: { id: pid(req), userId: uid(req) } });
    if (!d) throw new AppError('Draft not found', 404);
    res.json(await prisma.applicationDraft.update({ where: { id: d.id }, data: { status: 'REJECTED', approvedAt: null } }));
  } catch (e) { next(e); }
});

export default router;
