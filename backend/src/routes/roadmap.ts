import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { skillMatch } from '../services/intelligenceService.js';
import { applyTask, buildWeeks, rankSkillsByDemand, type RoadmapWeek } from '../lib/roadmapBuilder.js';

const router = Router();
router.use(authenticate);

const demo = () => (process.env.ALLOW_DEMO_DATA === 'true' ? {} : { source: { not: 'DEMO' } });

const gapInput = z.object({
  targetRole: z.string().trim().min(1).max(120),
  targetCompany: z.string().trim().max(120).optional(),
  jobId: z.string().uuid().optional(),
  durationWeeks: z.number().int().min(1).max(26).default(8),
});

/** Required skills come only from stored job listings. Returns the evidence it was derived from. */
async function deriveGap(userId: string, input: { targetRole: string; jobId?: string }) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { skills: true } });
  let lists: string[][];
  let basis: string;
  if (input.jobId) {
    const job = await prisma.job.findFirst({ where: { id: input.jobId, ...demo() }, select: { title: true, requiredSkills: true } });
    if (!job) throw new AppError('Job not found', 404);
    lists = [job.requiredSkills];
    basis = `1 job listing (${job.title})`;
  } else {
    const jobs = await prisma.job.findMany({
      where: { active: true, ...demo(), title: { contains: input.targetRole, mode: 'insensitive' } },
      select: { requiredSkills: true }, take: 500,
    });
    lists = jobs.map((j) => j.requiredSkills);
    basis = `${jobs.length} collected listing(s) whose title contains "${input.targetRole}"`;
  }
  const demand = rankSkillsByDemand(lists);
  const required = demand.map((d) => d.skill);
  const { missing, coverage } = skillMatch(user?.skills ?? [], required);
  return {
    userSkills: user?.skills ?? [], requiredSkills: required, missingSkills: missing,
    demand: demand.filter((d) => missing.includes(d.skill)),
    matchScore: required.length ? Math.round(coverage) : null,
    listingCount: lists.length, basis,
  };
}

// POST /api/roadmap/skill-gap
router.post('/skill-gap', async (req: AuthRequest, res: Response, next) => {
  try {
    const p = gapInput.pick({ targetRole: true, jobId: true }).safeParse(req.body);
    if (!p.success) throw new AppError(p.error.issues[0]!.message, 400);
    const gap = await deriveGap(req.user!.id, p.data);
    res.json({
      targetRole: p.data.targetRole, ...gap, niceToHaveSkills: [],
      note: gap.listingCount === 0 ? 'No collected listings match this role yet, so no skill gap can be computed.' : undefined,
    });
  } catch (err) { next(err); }
});

// POST /api/roadmap/generate
router.post('/generate', async (req: AuthRequest, res: Response, next) => {
  try {
    const p = gapInput.safeParse(req.body);
    if (!p.success) throw new AppError(p.error.issues[0]!.message, 400);
    const gap = await deriveGap(req.user!.id, p.data);
    if (gap.listingCount === 0) throw new AppError('No collected job listings match this role, so a skill-based roadmap cannot be generated yet.', 422);
    if (gap.missingSkills.length === 0) throw new AppError('Your profile already covers every skill required by the matching listings.', 422);

    const weeks = buildWeeks(gap.missingSkills, p.data.durationWeeks, p.data.targetRole);
    const roadmap = await prisma.roadmap.create({
      data: {
        userId: req.user!.id, title: `${p.data.targetRole} roadmap`, targetRole: p.data.targetRole,
        targetCompany: p.data.targetCompany, durationWeeks: weeks.length,
        skillGaps: gap.missingSkills, weeks: weeks as never, progress: 0,
      },
    });
    res.status(201).json({ roadmap, skillGap: { targetRole: p.data.targetRole, ...gap, niceToHaveSkills: [] }, message: 'Roadmap generated' });
  } catch (err) { next(err); }
});

// GET /api/roadmap
router.get('/', async (req: AuthRequest, res: Response, next) => {
  try {
    res.json(await prisma.roadmap.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' } }));
  } catch (err) { next(err); }
});

// GET /api/roadmap/:id
router.get('/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    const roadmap = await prisma.roadmap.findFirst({ where: { id: String(req.params['id']), userId: req.user!.id } });
    if (!roadmap) throw new AppError('Roadmap not found', 404);
    res.json(roadmap);
  } catch (err) { next(err); }
});

// PATCH /api/roadmap/:id/week/:weekId/task  — persists completion and recomputes progress
router.patch('/:id/week/:weekId/task', async (req: AuthRequest, res: Response, next) => {
  try {
    const body = z.object({ taskId: z.string().min(1).max(60), done: z.boolean() }).safeParse(req.body);
    if (!body.success) throw new AppError('taskId and done are required', 400);
    const rid = String(req.params['id']);
    const out = await prisma.$transaction(async (tx) => {
      const roadmap = await tx.roadmap.findFirst({ where: { id: rid, userId: req.user!.id } });
      if (!roadmap) throw new AppError('Roadmap not found', 404);
      const r = applyTask(roadmap.weeks as unknown as RoadmapWeek[], String(req.params['weekId']), body.data.taskId, body.data.done);
      if (!r.found) throw new AppError('Task not found', 404);
      return tx.roadmap.update({
        where: { id: rid },
        data: { weeks: r.weeks as never, progress: r.progress, completedAt: r.progress === 100 ? new Date() : null },
      });
    });
    res.json({ progress: out.progress, weeks: out.weeks });
  } catch (err) { next(err); }
});

// DELETE /api/roadmap/:id
router.delete('/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    await prisma.roadmap.deleteMany({ where: { id: String(req.params['id']), userId: req.user!.id } });
    res.json({ message: 'Roadmap deleted' });
  } catch (err) { next(err); }
});

export default router;
