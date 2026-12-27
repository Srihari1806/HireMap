import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { prisma } from '../utils/database.js';
import { computeMarket } from '../lib/market.js';

const router = Router();
router.use(authenticate);
const CAP = 8000;

// GET /api/market?role=&days=30 — figures from collected listings only (see coverage.note)
router.get('/', async (req: AuthRequest, res: Response, next) => {
  try {
    const q = z.object({ role: z.string().trim().max(80).optional(), days: z.coerce.number().int().min(7).max(90).default(30) }).parse(req.query);
    const now = new Date(), since = new Date(now.getTime() - q.days * 864e5);
    const rows = await prisma.job.findMany({
      where: { source: { notIn: ['MANUAL', 'DEMO'] }, OR: [{ status: 'ACTIVE' }, { status: 'EXPIRED', lastVerifiedAt: { gte: since } }], ...(q.role && { roleFamily: { equals: q.role, mode: 'insensitive' as const } }) },
      select: { company: true, location: true, employmentType: true, roleFamily: true, workMode: true, requiredSkills: true, status: true, source: true, firstSeenAt: true, lastVerifiedAt: true },
      take: CAP,
    });
    res.json({ ...computeMarket(rows, now, q.days), truncated: rows.length >= CAP, roleFilter: q.role ?? null });
  } catch (e) { next(e); }
});

export default router;
