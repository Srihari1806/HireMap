import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, requireAdmin, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { createManualJob } from '../services/manualJob.js';
import { seedRegistry, syncOne } from '../ingestion/runner.js';

const router = Router();
const demo = () => (process.env.ALLOW_DEMO_DATA === 'true' ? {} : { source: { notIn: ['DEMO', 'MANUAL'] } });
const idOf = (req: AuthRequest) => String(req.params['id']);

// ── Public: employer registry and coverage ───────────────────
router.get('/companies', async (_req, res: Response, next) => {
  try {
    const rows = await prisma.company.findMany({ orderBy: { name: 'asc' } });
    res.json(rows.map((c) => ({
      id: c.id, name: c.name, website: c.website, careerUrl: c.careerUrl, atsProvider: c.atsProvider, industry: c.industry,
      status: c.status, listingCount: c.listingCount, lastSyncAt: c.lastSyncAt, lastSuccessAt: c.lastSuccessAt, lastError: c.lastError,
    })));
  } catch (e) { next(e); }
});

// Facets reflect only what has actually been collected.
router.get('/facets', async (_req, res: Response, next) => {
  try {
    const where = { status: 'ACTIVE', ...demo() };
    const [roleFamily, employmentType, workMode, source, total, lastRun] = await Promise.all([
      prisma.job.groupBy({ by: ['roleFamily'], where, _count: true }),
      prisma.job.groupBy({ by: ['employmentType'], where, _count: true }),
      prisma.job.groupBy({ by: ['workMode'], where, _count: true }),
      prisma.job.groupBy({ by: ['source'], where, _count: true }),
      prisma.job.count({ where }),
      prisma.ingestionRun.findFirst({ orderBy: { startedAt: 'desc' }, select: { startedAt: true } }),
    ]);
    const pack = <T extends Record<string, unknown>>(rows: Array<T & { _count: number }>, k: keyof T) =>
      rows.map((r) => ({ value: (r[k] as string | null) ?? 'Unknown', count: r._count })).sort((a, b) => b.count - a.count);
    res.json({
      total, lastIngestionAt: lastRun?.startedAt ?? null,
      coverage: 'Listings collected from the registered company career boards only. Not the whole job market.',
      roleFamily: pack(roleFamily, 'roleFamily'), employmentType: pack(employmentType, 'employmentType'),
      workMode: pack(workMode, 'workMode'), source: pack(source, 'source'),
    });
  } catch (e) { next(e); }
});

// ── Authenticated user features ───────────────────────────────
router.use(authenticate);

router.get('/searches', async (req: AuthRequest, res: Response, next) => {
  try { res.json(await prisma.savedSearch.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' } })); } catch (e) { next(e); }
});
router.post('/searches', async (req: AuthRequest, res: Response, next) => {
  try {
    const p = z.object({ name: z.string().trim().min(1).max(80), filters: z.record(z.string().max(200)).refine((o) => Object.keys(o).length <= 20) }).safeParse(req.body);
    if (!p.success) throw new AppError('Invalid saved search', 400);
    if ((await prisma.savedSearch.count({ where: { userId: req.user!.id } })) >= 25) throw new AppError('Saved search limit reached', 409);
    res.status(201).json(await prisma.savedSearch.create({ data: { userId: req.user!.id, name: p.data.name, filters: p.data.filters } }));
  } catch (e) { next(e); }
});
router.delete('/searches/:id', async (req: AuthRequest, res: Response, next) => {
  try { await prisma.savedSearch.deleteMany({ where: { id: idOf(req), userId: req.user!.id } }); res.json({ ok: true }); } catch (e) { next(e); }
});

router.get('/watchlist', async (req: AuthRequest, res: Response, next) => {
  try { res.json((await prisma.watchedCompany.findMany({ where: { userId: req.user!.id }, select: { companyId: true } })).map((w) => w.companyId)); } catch (e) { next(e); }
});
router.put('/watchlist/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    if (!(await prisma.company.findUnique({ where: { id: idOf(req) }, select: { id: true } }))) throw new AppError('Company not found', 404);
    await prisma.watchedCompany.upsert({ where: { userId_companyId: { userId: req.user!.id, companyId: idOf(req) } }, update: {}, create: { userId: req.user!.id, companyId: idOf(req) } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/watchlist/:id', async (req: AuthRequest, res: Response, next) => {
  try { await prisma.watchedCompany.deleteMany({ where: { companyId: idOf(req), userId: req.user!.id } }); res.json({ ok: true }); } catch (e) { next(e); }
});

// Manual import: a pasted description or URL. Stored as the user's private, UNVERIFIED listing.
router.post('/manual', async (req: AuthRequest, res: Response, next) => {
  try {
    const p = z.object({
      url: z.string().url().max(1000), title: z.string().trim().min(1).max(200), company: z.string().trim().min(1).max(200),
      description: z.string().trim().min(20).max(50_000), location: z.string().trim().max(300).optional(),
    }).safeParse(req.body);
    if (!p.success) throw new AppError(`${p.error.issues[0]!.path.join('.')}: ${p.error.issues[0]!.message}`, 400);
    const job = await createManualJob(req.user!.id, { url: p.data.url, title: p.data.title, company: p.data.company, description: p.data.description, location: p.data.location });
    res.status(201).json(job);
  } catch (e) { next(e); }
});
router.get('/manual', async (req: AuthRequest, res: Response, next) => {
  try { res.json(await prisma.job.findMany({ where: { source: 'MANUAL', createdById: req.user!.id }, orderBy: { createdAt: 'desc' } })); } catch (e) { next(e); }
});

// ── Admin: registry operations ────────────────────────────────
router.post('/admin/seed', requireAdmin, async (_req, res: Response, next) => { try { res.json({ companies: await seedRegistry() }); } catch (e) { next(e); } });
router.post('/admin/sync/:id', requireAdmin, async (req: AuthRequest, res: Response, next) => { try { res.json(await syncOne(idOf(req), 'manual')); } catch (e) { next(e); } });
router.get('/admin/runs', requireAdmin, async (_req, res: Response, next) => {
  try { res.json(await prisma.ingestionRun.findMany({ orderBy: { startedAt: 'desc' }, take: 100, include: { company: { select: { name: true } } } })); } catch (e) { next(e); }
});

export default router;
