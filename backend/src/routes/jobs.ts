import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/database.js';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { track } from '../services/analytics.js';
import { AppError } from '../middleware/errorHandler.js';
import { EXTERNAL_STATUSES, statusSchema } from '../lib/applicationStatus.js';

// Demo rows (source = DEMO) are fixtures, never shown as real listings unless explicitly enabled.
const demoFilter = () => (process.env.ALLOW_DEMO_DATA === 'true' ? { source: { not: 'MANUAL' } } : { source: { notIn: ['DEMO', 'MANUAL'] } });

const router = Router();

// GET /api/jobs
router.get('/', async (req: Request, res: Response, next) => {
  try {
    const {
      page = '1', limit = '20', type, domain, location,
      remote, search, source, sortBy, company, roleFamily, employmentType, workMode,
      skills, gradYear, maxExperience, freshnessDays, includeExpired,
    } = req.query as Record<string, string | undefined>;

    const pageNum = Math.max(1, parseInt(page ?? '1') || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit ?? '20') || 20));
    const skip = (pageNum - 1) * limitNum;

    const and: Record<string, unknown>[] = [];
    const where: Record<string, unknown> = { ...(includeExpired === 'true' ? {} : { status: 'ACTIVE' }), ...demoFilter(), AND: and };
    if (company) where['company'] = { equals: company, mode: 'insensitive' };
    if (roleFamily) where['roleFamily'] = roleFamily;
    if (employmentType) where['employmentType'] = employmentType;
    if (workMode) where['workMode'] = workMode;
    // Skill filter: listing must require every requested skill (case-insensitive exact names from the facet list).
    if (skills) for (const k of skills.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 10)) and.push({ requiredSkills: { has: k } });
    // Graduation-year filter keeps listings that name the year OR say nothing; explicit mismatches are excluded.
    const gy = parseInt(gradYear ?? '');
    if (gy) and.push({ OR: [{ graduationYears: { has: gy } }, { graduationYears: { isEmpty: true } }] });
    const mx = parseInt(maxExperience ?? '');
    if (Number.isFinite(mx)) and.push({ OR: [{ experienceMinYears: null }, { experienceMinYears: { lte: mx } }] });
    const fd = parseInt(freshnessDays ?? '');
    if (fd > 0) where['lastVerifiedAt'] = { gte: new Date(Date.now() - fd * 86_400_000) };
    if (type) where['type'] = type;
    if (domain) where['domain'] = { has: domain };
    if (location) where['location'] = { contains: location, mode: 'insensitive' };
    if (remote === 'true') where['remote'] = true;
    if (source) where['source'] = source === 'DEMO' && process.env.ALLOW_DEMO_DATA !== 'true' ? '__none__' : source;
    if (search) {
      where['OR'] = [
        { title: { contains: search, mode: 'insensitive' } },
        { company: { contains: search, mode: 'insensitive' } },
      ];
    }

    const orderBy: Record<string, string> =
      sortBy === 'salary' ? { salaryMax: 'desc' } : { postedAt: 'desc' }; // postedAt = publish date when disclosed, else first-seen date

    const [jobs, total] = await Promise.all([
      prisma.job.findMany({ where, skip, take: limitNum, orderBy }),
      prisma.job.count({ where }),
    ]);

    const totalPages = Math.ceil(total / limitNum);

    res.json({
      jobs,
      pagination: {
        page: pageNum, limit: limitNum, total,
        totalPages, hasNext: pageNum < totalPages, hasPrev: pageNum > 1,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/jobs/stats/overview
router.get('/stats/overview', async (_req: Request, res: Response, next) => {
  try {
    const [totalJobs, internships, remoteJobs, fullTimeJobs] = await Promise.all([
      prisma.job.count({ where: { status: 'ACTIVE', ...demoFilter() } }),
      prisma.job.count({ where: { active: true, ...demoFilter(), type: 'INTERNSHIP' } }),
      prisma.job.count({ where: { active: true, ...demoFilter(), remote: true } }),
      prisma.job.count({ where: { active: true, ...demoFilter(), type: 'FULL_TIME' } }),
    ]);
    res.json({ totalJobs, internships, remoteJobs, fullTimeJobs });
  } catch (err) {
    next(err);
  }
});

// GET /api/jobs/user/applications
router.get('/user/applications', authenticate, async (req: AuthRequest, res: Response, next) => {
  try {
    const applications = await prisma.application.findMany({
      where: { userId: req.user!.id },
      include: {
        job: {
          select: {
            id: true, title: true, company: true, type: true,
            location: true, remote: true, stipend: true, ctc: true, deadline: true, applyUrl: true, sourceUrl: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(applications);
  } catch (err) {
    next(err);
  }
});

// GET /api/jobs/:id
router.get('/:id', async (req: Request, res: Response, next) => {
  try {
    const job = await prisma.job.findFirst({ where: { id: req.params['id'] as string, ...demoFilter() } });
    if (!job) throw new AppError('Job not found', 404);
    res.json(job);
  } catch (err) {
    next(err);
  }
});

// POST /api/jobs/:id/save
router.post('/:id/save', authenticate, async (req: AuthRequest, res: Response, next) => {
  try {
    const jobId = req.params['id'] as string;
    const userId = req.user!.id;

    if (!(await prisma.job.findFirst({ where: { id: jobId, ...demoFilter() }, select: { id: true } }))) throw new AppError('Job not found', 404);
    const existing = await prisma.application.findFirst({ where: { userId, jobId } });
    if (existing) {
      res.json({ message: 'Already saved', application: existing });
      return;
    }

    const application = await prisma.application.create({
      data: { userId, jobId, status: 'SAVED' },
    });
    res.status(201).json({ message: 'Job saved', application });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/jobs/:id/status
router.patch('/:id/status', authenticate, async (req: AuthRequest, res: Response, next) => {
  try {
    const parsed = z.object({ status: statusSchema, notes: z.string().max(2000).optional() }).safeParse(req.body);
    if (!parsed.success) throw new AppError(`Invalid status. Allowed: ${statusSchema.options.join(', ')}`, 400);
    const { status, notes } = parsed.data;
    const jobId = req.params['id'] as string;
    const userId = req.user!.id;
    if (!(await prisma.job.findFirst({ where: { id: jobId, ...demoFilter() }, select: { id: true } }))) throw new AppError('Job not found', 404);

    const app = await prisma.application.upsert({
      where: { userId_jobId: { userId, jobId } },
      update: { status, ...(notes !== undefined && { notes }), ...(status === 'APPLIED' && { appliedAt: new Date() }) },
      create: { userId, jobId, status, notes, ...(status === 'APPLIED' && { appliedAt: new Date() }) },
    });

    if (EXTERNAL_STATUSES.has(status)) track(userId, 'application_outcome_recorded', { jobId, status });
    res.json(app);
  } catch (err) {
    next(err);
  }
});

export default router;
