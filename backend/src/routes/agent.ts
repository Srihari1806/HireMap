import { Router } from 'express';
import type { Response } from 'express';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { analyzeJob, briefBatch, buildBrief, getInsights, githubAnalysis, importJob, importResume, recordOutcome, setBriefSettings } from '../services/agent.js';
import { WORKFLOWS, callWorkflow, n8nBase, sharedSecret, type WorkflowName } from '../services/n8n.js';

// Step endpoints (called by the frontend in direct mode, and by n8n HTTP nodes with the user's forwarded token),
// plus the workflow entry point and the one secret-protected route the scheduled brief uses.

const router = Router();
const heavy = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Try again in a few minutes.' } });
const uid = (r: AuthRequest) => r.user!.id;
const idOf = (r: AuthRequest) => String(r.params['id']);

// ── n8n-only, secret-protected (registered before the user routes' authenticate) ──
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
router.post('/n8n/brief-batch', async (req, res, next) => {
  const secret = sharedSecret();
  if (!secret || !same(req.header('x-hiremap-secret') ?? '', secret)) { res.status(404).json({ error: 'Route not found' }); return; }
  try { res.json({ messages: await briefBatch() }); } catch (e) { next(e); }
});

router.use(authenticate);

router.post('/github', heavy, async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ username: z.string().trim().min(1).max(200), save: z.boolean().optional() }).parse(req.body);
    res.json(await githubAnalysis(uid(req), b.username, b.save ?? false));
  } catch (e) { next(e); }
});
router.post('/resume-import', async (req: AuthRequest, res: Response, next) => {
  try { res.json(await importResume(uid(req), z.object({ resumeId: z.string().uuid() }).parse(req.body).resumeId)); } catch (e) { next(e); }
});
router.post('/jobs/import', heavy, async (req: AuthRequest, res: Response, next) => { try { res.status(201).json(await importJob(uid(req), req.body)); } catch (e) { next(e); } });
router.get('/jobs/:id/analysis', heavy, async (req: AuthRequest, res: Response, next) => {
  try { res.json(await analyzeJob(uid(req), idOf(req), { useAi: req.query['ai'] !== 'false' })); } catch (e) { next(e); }
});
router.post('/outcome', async (req: AuthRequest, res: Response, next) => { try { res.json(await recordOutcome(uid(req), req.body)); } catch (e) { next(e); } });
router.get('/insights', async (req: AuthRequest, res: Response, next) => { try { res.json(await getInsights(uid(req))); } catch (e) { next(e); } });
router.get('/brief', async (req: AuthRequest, res: Response, next) => { try { res.json(await buildBrief(uid(req))); } catch (e) { next(e); } });
router.get('/brief/settings', async (req: AuthRequest, res: Response, next) => {
  try { res.json(await prisma.user.findUnique({ where: { id: uid(req) }, select: { briefEnabled: true, briefChannel: true, telegramChatId: true } })); } catch (e) { next(e); }
});
router.put('/brief/settings', async (req: AuthRequest, res: Response, next) => { try { res.json(await setBriefSettings(uid(req), req.body)); } catch (e) { next(e); } });

router.get('/status', (_req, res) => {
  let base: string | null = null; let configError: string | null = null;
  try { base = n8nBase()?.origin ?? null; } catch (e) { configError = (e as Error).message; }
  res.json({ mode: base && sharedSecret() ? 'n8n' : 'direct', n8nConfigured: !!base, secretConfigured: !!sharedSecret(), configError });
});

// One entry point for the four workflows. With n8n configured the request is orchestrated there; without it the same steps run in-process.
router.post('/workflows/:name', heavy, async (req: AuthRequest, res: Response, next) => {
  try {
    const name = z.enum(WORKFLOWS).parse(req.params['name']) as WorkflowName;
    const token = (req.headers.authorization ?? '').slice(7);
    if (n8nBase()) { res.json({ via: 'n8n', result: await callWorkflow(name, token, req.body) }); return; }
    const u = uid(req);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (name === 'candidate-intelligence') {
      const out: Record<string, unknown> = {};
      if (typeof b['resumeId'] === 'string') out['resume'] = await importResume(u, b['resumeId']);
      if (typeof b['githubUsername'] === 'string' && b['githubUsername']) out['github'] = await githubAnalysis(u, b['githubUsername'], b['save'] !== false);
      if (!Object.keys(out).length) throw new AppError('Provide resumeId and/or githubUsername', 400);
      res.json({ via: 'direct', result: out });
    } else if (name === 'opportunity-analysis') {
      const jobId = typeof b['jobId'] === 'string' ? b['jobId'] : (await importJob(u, b)).jobId;
      res.json({ via: 'direct', result: await analyzeJob(u, jobId, { useAi: b['ai'] !== false }) });
    } else if (name === 'feedback') {
      const application = await recordOutcome(u, b);
      res.json({ via: 'direct', result: { application, insights: await getInsights(u) } });
    } else res.json({ via: 'direct', result: await buildBrief(u) });
  } catch (e) { next(e); }
});

export default router;
