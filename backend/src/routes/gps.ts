import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { CandidateProfile, counts } from '../lib/candidate.js';
import { buildGps, carryDone, compareTracks, type GpsGraph } from '../lib/gps.js';
import { audit } from '../services/autopilot.js';
import { track } from '../services/analytics.js';

const router = Router();
router.use(authenticate);
const rid = (r: AuthRequest) => String(r.params['id']);

async function profileOf(userId: string) {
  const row = await prisma.candidateProfile.findUnique({ where: { userId } });
  if (!row) throw new AppError('Create your candidate profile first so the roadmap knows what you already have.', 409);
  return { row, profile: CandidateProfile.parse(row.data) };
}
const haveOf = (p: CandidateProfile) => p.skills.filter(counts).map((s) => s.name);

async function graphFor(userId: string, targetRole: string, done: string[]) {
  const { row, profile } = await profileOf(userId);
  const jobs = await prisma.job.findMany({
    where: { active: true, OR: [{ source: { notIn: ['MANUAL', 'DEMO'] } }, { createdById: userId }], AND: [{ OR: [{ title: { contains: targetRole, mode: 'insensitive' } }, { roleFamily: { contains: targetRole, mode: 'insensitive' } }] }] },
    select: { id: true, title: true, company: true, requiredSkills: true }, take: 500,
  });
  if (!jobs.length) throw new AppError('No collected listings match this role yet, so no roadmap can be built from real requirements. Sync more companies or try a broader role name.', 422);
  return { graph: buildGps({ have: haveOf(profile), jobs, targetRole, weeklyHours: profile.preferences.weeklyLearningHours, done }), version: row.version };
}
const progressOf = (g: GpsGraph) => (g.nodes.length ? Math.round((g.nodes.filter((n) => n.status === 'DONE').length / g.nodes.length) * 100) : 100);

router.post('/generate', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ targetRole: z.string().trim().min(2).max(100) }).parse(req.body);
    const { graph, version } = await graphFor(req.user!.id, b.targetRole, []);
    if (!graph.nodes.length) throw new AppError('Your confirmed skills already cover every skill these listings ask for.', 422);
    const r = await prisma.roadmap.create({ data: { userId: req.user!.id, title: `${b.targetRole} — Career GPS`, targetRole: b.targetRole, durationWeeks: Math.max(...graph.nodes.map((n) => n.week)), skillGaps: graph.nodes.map((n) => n.skill), weeks: [] as never, graph: graph as never, profileVersion: version, progress: progressOf(graph) } });
    await audit(req.user!.id, 'gps.generated', { roadmapId: r.id, nodes: graph.nodes.length, listings: graph.basis.listings });
    res.status(201).json({ id: r.id, graph, stale: false });
  } catch (e) { next(e); }
});

router.get('/', async (req: AuthRequest, res: Response, next) => {
  try { res.json((await prisma.roadmap.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, title: true, targetRole: true, progress: true, createdAt: true, graph: true } })).filter((r) => r.graph).map(({ graph: _g, ...r }) => r)); } catch (e) { next(e); }
});

router.get('/compare', async (req: AuthRequest, res: Response, next) => {
  try {
    const { profile } = await profileOf(req.user!.id);
    res.json({ tracks: compareTracks(haveOf(profile)), note: 'Skill lists per track are HireMap\'s curated reference, not market data. Counts use only your confirmed or resume-extracted skills.' });
  } catch (e) { next(e); }
});

router.get('/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    const r = await prisma.roadmap.findFirst({ where: { id: rid(req), userId: req.user!.id } });
    if (!r?.graph) throw new AppError('Roadmap not found', 404);
    const cur = (await prisma.candidateProfile.findUnique({ where: { userId: req.user!.id }, select: { version: true } }))?.version ?? null;
    res.json({ id: r.id, title: r.title, graph: r.graph as unknown as GpsGraph, progress: r.progress, stale: cur !== null && cur !== r.profileVersion });
  } catch (e) { next(e); }
});

async function rebuild(userId: string, id: string) {
  const r = await prisma.roadmap.findFirst({ where: { id, userId } });
  if (!r?.graph) throw new AppError('Roadmap not found', 404);
  const old = r.graph as unknown as GpsGraph;
  const { graph, version } = await graphFor(userId, r.targetRole, carryDone(old.nodes));
  const saved = await prisma.roadmap.update({ where: { id }, data: { graph: graph as never, profileVersion: version, progress: progressOf(graph), skillGaps: graph.nodes.map((n) => n.skill) } });
  return { id: saved.id, graph, progress: saved.progress, stale: false };
}
router.post('/:id/refresh', async (req: AuthRequest, res: Response, next) => { try { res.json(await rebuild(req.user!.id, rid(req))); } catch (e) { next(e); } });

// Marking a node done records your progress. It does NOT change your skills unless you ask for that (addToProfile).
router.patch('/:id/nodes/:nodeId', async (req: AuthRequest, res: Response, next) => {
  try {
    const b = z.object({ done: z.boolean(), addToProfile: z.boolean().default(false) }).parse(req.body);
    const uid = req.user!.id, id = rid(req), nodeId = String(req.params['nodeId']);
    const out = await prisma.$transaction(async (tx) => {
      const r = await tx.roadmap.findFirst({ where: { id, userId: uid } });
      if (!r?.graph) throw new AppError('Roadmap not found', 404);
      const g = r.graph as unknown as GpsGraph;
      const n = g.nodes.find((x) => x.id === nodeId);
      if (!n) throw new AppError('Node not found', 404);
      n.status = b.done ? 'DONE' : 'TODO';
      return { saved: await tx.roadmap.update({ where: { id }, data: { graph: g as never, progress: progressOf(g) } }), skill: n.skill };
    });
    if (b.done) track(uid, 'roadmap_task_completed');
    let rebuilt = null;
    if (b.done && b.addToProfile) {
      const { row, profile } = await profileOf(uid);
      if (!haveOf(profile).some((s) => s.toLowerCase() === out.skill.toLowerCase())) {
        profile.skills.push({ name: out.skill, source: 'CONFIRMED', evidence: 'Added by you after finishing this Career GPS node' });
        await prisma.candidateProfile.update({ where: { userId: uid }, data: { data: profile as never, version: row.version + 1 } });
        await audit(uid, 'gps.skill.added', { roadmapId: id, skill: out.skill });
      }
      rebuilt = await rebuild(uid, id); // matches and the roadmap now reflect the new skill
    }
    res.json(rebuilt ?? { id, graph: out.saved.graph, progress: out.saved.progress, stale: false });
  } catch (e) { next(e); }
});

router.delete('/:id', async (req: AuthRequest, res: Response, next) => { try { await prisma.roadmap.deleteMany({ where: { id: rid(req), userId: req.user!.id } }); res.json({ ok: true }); } catch (e) { next(e); } });

export default router;
