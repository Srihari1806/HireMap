import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { CLIENT_EVENTS, computeMetrics, type EventRow } from '../lib/analytics.js';
import { track } from '../services/analytics.js';

const router = Router();
router.use(authenticate);

// POST /api/analytics/events — only the two events the browser is allowed to report; everything else is recorded server-side.
router.post('/events', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ name: z.enum(CLIENT_EVENTS), jobId: z.string().uuid().optional() }).parse(req.body);
    const recent = await prisma.analyticsEvent.count({ where: { userId: req.user!.id, at: { gte: new Date(Date.now() - 3600e3) } } });
    if (recent > 300) throw new AppError('Too many events', 429);
    track(req.user!.id, b.name, { jobId: b.jobId });
    res.status(202).json({ ok: true });
  } catch (e) { next(e); }
});

// GET /api/analytics/metrics — YOUR metrics, from your own events
router.get('/metrics', async (req: AuthRequest, res: Response, next) => {
  try {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { createdAt: true } });
    const rows = await prisma.analyticsEvent.findMany({ where: { userId: req.user!.id }, orderBy: { at: 'asc' }, take: 5000, select: { name: true, at: true, props: true } });
    res.json(computeMetrics(u.createdAt, rows.map((r) => ({ name: r.name, at: r.at, props: r.props as EventRow['props'] }))));
  } catch (e) { next(e); }
});

// POST /api/analytics/feedback
router.post('/feedback', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ page: z.string().trim().max(80), rating: z.number().int().min(1).max(5).optional(), message: z.string().trim().min(3).max(1000) }).parse(req.body);
    if ((await prisma.feedback.count({ where: { userId: req.user!.id, at: { gte: new Date(Date.now() - 3600e3) } } })) >= 10) throw new AppError('Please wait before sending more feedback', 429);
    await prisma.feedback.create({ data: { userId: req.user!.id, ...b } });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

export default router;
