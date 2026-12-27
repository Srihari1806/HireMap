import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { encrypt } from '../services/crypto.js';
import { PROVIDERS, allowLocalModels, complete, monthSpend } from '../services/llm.js';
import { audit } from '../services/autopilot.js';

const router = Router();
router.use(authenticate);

const publicConfig = (c: Awaited<ReturnType<typeof prisma.aIConfig.findUnique>>) =>
  c && {
    provider: c.provider, model: c.model, baseUrl: c.baseUrl, hasKey: !!c.encryptedKey, keyLast4: c.keyLast4,
    monthlyBudgetUsd: c.monthlyBudgetUsd, inputPricePerM: c.inputPricePerM, outputPricePerM: c.outputPricePerM,
    maxRunsPerHour: c.maxRunsPerHour, killSwitch: c.killSwitch, dailyCallLimit: c.dailyCallLimit, maxCallsPerTask: c.maxCallsPerTask,
    consent: !!c.consentAt && c.consentProvider === c.provider, consentAt: c.consentAt,
  };

// GET /api/ai/config
router.get('/config', async (req: AuthRequest, res: Response, next) => {
  try {
    const c = await prisma.aIConfig.findUnique({ where: { userId: req.user!.id } });
    res.json({ config: publicConfig(c), providers: PROVIDERS, allowLocal: allowLocalModels() });
  } catch (err) { next(err); }
});

const configSchema = z.object({
  provider: z.enum(PROVIDERS),
  model: z.string().trim().max(120),
  baseUrl: z.string().url().max(300).nullish(),
  apiKey: z.string().trim().max(500).optional(), // omitted = keep, '' = remove
  monthlyBudgetUsd: z.number().min(0).max(1000),
  inputPricePerM: z.number().min(0).max(1000),
  outputPricePerM: z.number().min(0).max(1000),
  maxRunsPerHour: z.number().int().min(1).max(30),
  dailyCallLimit: z.number().int().min(1).max(500).default(60),
  maxCallsPerTask: z.number().int().min(1).max(20).default(6),
});

// PUT /api/ai/config
router.put('/config', async (req: AuthRequest, res: Response, next) => {
  try {
    const parsed = configSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(parsed.error.issues[0].message, 400);
    const { apiKey, ...rest } = parsed.data;
    if (rest.provider === 'local' && !allowLocalModels()) throw new AppError('Local models are disabled on this server', 400);
    const prev = await prisma.aIConfig.findUnique({ where: { userId: req.user!.id } });
    // Consent is tied to one provider and one key: changing either withdraws it.
    const withdraw = !!prev && (prev.provider !== rest.provider || apiKey !== undefined);
    const data = {
      ...rest,
      ...(withdraw && { consentProvider: null, consentAt: null }),
      baseUrl: rest.provider === 'local' ? rest.baseUrl ?? null : null,
      ...(apiKey !== undefined && {
        encryptedKey: apiKey ? encrypt(apiKey) : null,
        keyLast4: apiKey ? apiKey.slice(-4) : null,
      }),
    };
    const c = await prisma.aIConfig.upsert({
      where: { userId: req.user!.id }, create: { userId: req.user!.id, ...data }, update: data,
    });
    await audit(req.user!.id, 'ai.config.updated', { provider: c.provider, model: c.model, keyChanged: apiKey !== undefined });
    res.json({ config: publicConfig(c) });
  } catch (err) { next(err); }
});

// POST /api/ai/consent  { accept: boolean } — explicit consent to send resume/profile text to the configured provider
router.post('/consent', async (req: AuthRequest, res: Response, next) => {
  try {
    const accept = z.object({ accept: z.boolean() }).parse(req.body).accept;
    const userId = req.user!.id;
    const cfg = await prisma.aIConfig.findUnique({ where: { userId } });
    if (!cfg || (!cfg.encryptedKey && cfg.provider !== 'local')) throw new AppError('Save a provider and API key first', 400);
    await prisma.aIConfig.update({ where: { userId }, data: accept ? { consentProvider: cfg.provider, consentAt: new Date() } : { consentProvider: null, consentAt: null } });
    await audit(userId, accept ? 'ai.consent.granted' : 'ai.consent.withdrawn', { provider: cfg.provider });
    res.json({ consent: accept, provider: cfg.provider });
  } catch (err) { next(err); }
});

// POST /api/ai/test
router.post('/test', async (req: AuthRequest, res: Response, next) => {
  try {
    const r = await complete(req.user!.id, {
      purpose: 'connection-test', system: 'You are a connectivity check.',
      prompt: `Reply with the word OK. (${Date.now()})`, maxTokens: 20,
    });
    res.json({ ok: true, reply: r.text.slice(0, 100), costUsd: r.costUsd });
  } catch (err) { next(err); }
});

// GET /api/ai/usage
router.get('/usage', async (req: AuthRequest, res: Response, next) => {
  try {
    const userId = req.user!.id;
    const [spend, cfg, calls] = await Promise.all([
      monthSpend(userId),
      prisma.aIConfig.findUnique({ where: { userId }, select: { monthlyBudgetUsd: true } }),
      prisma.lLMCall.findMany({
        where: { userId }, orderBy: { createdAt: 'desc' }, take: 50,
        select: { id: true, provider: true, model: true, purpose: true, inputTokens: true, outputTokens: true, costUsd: true, cached: true, ok: true, error: true, latencyMs: true, createdAt: true },
      }),
    ]);
    res.json({ monthSpendUsd: spend, monthlyBudgetUsd: cfg?.monthlyBudgetUsd ?? 0, calls });
  } catch (err) { next(err); }
});

// POST /api/ai/kill-switch  { on: boolean }
router.post('/kill-switch', async (req: AuthRequest, res: Response, next) => {
  try {
    const on = req.body?.on === true;
    const userId = req.user!.id;
    await prisma.aIConfig.upsert({ where: { userId }, create: { userId, killSwitch: on }, update: { killSwitch: on } });
    let stopped = 0;
    if (on) {
      ({ count: stopped } = await prisma.workflowRun.updateMany({
        where: { workflow: { userId }, status: { in: ['RUNNING', 'WAITING_APPROVAL'] } },
        data: { status: 'STOPPED', finishedAt: new Date() },
      }));
    }
    await audit(userId, on ? 'killswitch.on' : 'killswitch.off', { stoppedRuns: stopped });
    res.json({ killSwitch: on, stoppedRuns: stopped });
  } catch (err) { next(err); }
});

// GET /api/ai/audit
router.get('/audit', async (req: AuthRequest, res: Response, next) => {
  try {
    res.json(await prisma.auditLog.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 100 }));
  } catch (err) { next(err); }
});

export default router;
