import { Router } from 'express';
import type { Request, Response } from 'express';
import { authenticate, requireAdmin, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { z } from 'zod';

const jobInput = z.object({
  title: z.string().trim().min(1).max(200),
  company: z.string().trim().min(1).max(200),
  type: z.enum(['INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'FREELANCE']).default('FULL_TIME'),
  domain: z.array(z.string().max(60)).max(20).default([]),
  location: z.string().max(200).default('Remote'),
  remote: z.boolean().default(false),
  requiredSkills: z.array(z.string().max(60)).max(60).default([]),
  preferredSkills: z.array(z.string().max(60)).max(60).default([]),
  description: z.string().max(20000).optional(),
  sourceUrl: z.string().url().max(1000),
  deadline: z.coerce.date().optional(),
}).strict();

const router = Router();

// All admin routes require auth + admin role
router.use(authenticate as (req: Request, res: Response, next: () => void) => void);
router.use(requireAdmin as (req: Request, res: Response, next: () => void) => void);

// GET /api/admin/stats
router.get('/stats', async (_req: AuthRequest, res: Response, next) => {
  try {
    const [totalUsers, totalJobs, totalApplications] = await Promise.all([
      prisma.user.count(),
      prisma.job.count(),
      prisma.application.count(),
    ]);
    res.json({ totalUsers, totalJobs, totalApplications });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/users
router.get('/users', async (_req: AuthRequest, res: Response, next) => {
  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, email: true, name: true, role: true,
        college: true, branch: true, createdAt: true,
      },
    });
    res.json(users);
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/jobs  — manually add a job
router.post('/jobs', async (req: AuthRequest, res: Response, next) => {
  try {
    const parsed = jobInput.safeParse(req.body);
    if (!parsed.success) throw new AppError(`${parsed.error.issues[0]!.path.join('.')}: ${parsed.error.issues[0]!.message}`, 400);

    const job = await prisma.job.create({
      data: { ...parsed.data, source: 'ADMIN', verified: false, postedAt: new Date() },
    });
    res.status(201).json(job);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/jobs/:id/verify
router.patch('/jobs/:id/verify', async (req: AuthRequest, res: Response, next) => {
  try {
    const job = await prisma.job.update({
      where: { id: req.params['id'] as string },
      data: { verified: true },
    });
    res.json(job);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/jobs/:id
router.delete('/jobs/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    await prisma.job.update({
      where: { id: req.params['id'] as string },
      data: { active: false },
    });
    res.json({ message: 'Job deactivated' });
  } catch (err) {
    next(err);
  }
});

// Placeholder removed

export default router;
