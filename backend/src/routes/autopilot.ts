import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { SCHEDULES, TEMPLATES, audit, control, decide, graphSchema, startRun } from '../services/autopilot.js';

const router = Router();
router.use(authenticate);

const id = (req: AuthRequest) => String(req.params.id);

async function own(req: AuthRequest) {
  const wf = await prisma.workflow.findFirst({ where: { id: id(req), userId: req.user!.id } });
  if (!wf) throw new AppError('Workflow not found', 404);
  return wf;
}

// GET /api/autopilot/templates
router.get('/templates', (_req, res) => {
  res.json(Object.entries(TEMPLATES).map(([key, t]) => ({ key, name: t.name, description: t.description, schedule: t.schedule })));
});

// GET /api/autopilot/workflows
router.get('/workflows', async (req: AuthRequest, res: Response, next) => {
  try {
    res.json(await prisma.workflow.findMany({
      where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' },
      include: { runs: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, createdAt: true } } },
    }));
  } catch (err) { next(err); }
});

// POST /api/autopilot/workflows  { name?, template? }
router.post('/workflows', async (req: AuthRequest, res: Response, next) => {
  try {
    const key = String(req.body?.template ?? '');
    const t = TEMPLATES[key];
    const name = String(req.body?.name || t?.name || 'Untitled workflow').slice(0, 80);
    const graph = t?.graph ?? { nodes: [{ id: 'n1', type: 'trigger', position: { x: 40, y: 120 }, data: { label: 'Trigger', config: {} } }], edges: [] };
    const wf = await prisma.workflow.create({
      data: { userId: req.user!.id, name, template: t ? key : null, graph: graph as never, schedule: t?.schedule ?? 'manual' },
    });
    await audit(req.user!.id, 'workflow.created', { workflowId: wf.id, template: wf.template });
    res.status(201).json(wf);
  } catch (err) { next(err); }
});

// GET /api/autopilot/workflows/:id
router.get('/workflows/:id', async (req: AuthRequest, res: Response, next) => {
  try { res.json(await own(req)); } catch (err) { next(err); }
});

const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  graph: graphSchema.optional(),
  schedule: z.enum(['manual', ...Object.keys(SCHEDULES)] as [string, ...string[]]).optional(),
  enabled: z.boolean().optional(),
});

// PUT /api/autopilot/workflows/:id
router.put('/workflows/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    await own(req);
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(`${parsed.error.issues[0].path.join('.')}: ${parsed.error.issues[0].message}`, 400);
    const wf = await prisma.workflow.update({ where: { id: id(req) }, data: { ...parsed.data, graph: parsed.data.graph as never } });
    if (parsed.data.enabled !== undefined || parsed.data.schedule) {
      await audit(req.user!.id, 'workflow.schedule.changed', { workflowId: wf.id, enabled: wf.enabled, schedule: wf.schedule });
    }
    res.json(wf);
  } catch (err) { next(err); }
});

// DELETE /api/autopilot/workflows/:id
router.delete('/workflows/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    await own(req);
    await prisma.workflow.delete({ where: { id: id(req) } });
    await audit(req.user!.id, 'workflow.deleted', { workflowId: id(req) });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/autopilot/workflows/:id/run
router.post('/workflows/:id/run', async (req: AuthRequest, res: Response, next) => {
  try { res.status(202).json(await startRun(id(req), req.user!.id, 'manual')); } catch (err) { next(err); }
});

// GET /api/autopilot/workflows/:id/runs
router.get('/workflows/:id/runs', async (req: AuthRequest, res: Response, next) => {
  try {
    await own(req);
    res.json(await prisma.workflowRun.findMany({ where: { workflowId: id(req) }, orderBy: { createdAt: 'desc' }, take: 20 }));
  } catch (err) { next(err); }
});

// POST /api/autopilot/runs/:id/approve | reject
router.post('/runs/:id/approve', async (req: AuthRequest, res: Response, next) => {
  try { res.json(await decide(id(req), req.user!.id, true)); } catch (err) { next(err); }
});
router.post('/runs/:id/reject', async (req: AuthRequest, res: Response, next) => {
  try { res.json(await decide(id(req), req.user!.id, false)); } catch (err) { next(err); }
});

for (const action of ['pause', 'resume', 'cancel', 'retry'] as const) {
  router.post(`/runs/:id/${action}`, async (req: AuthRequest, res: Response, next) => {
    try { res.json(await control(id(req), req.user!.id, action)); } catch (err) { next(err); }
  });
}

export default router;
