import { Router } from 'express';
import type { Response } from 'express';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { prisma } from '../utils/database.js';
import { CandidateProfile } from '../lib/candidate.js';
import { jobToFacts } from '../lib/eligibility.js';
import { evaluateMatch } from '../lib/match.js';
import { monthSpend } from '../services/llm.js';
import type { GpsGraph } from '../lib/gps.js';

const router = Router();
router.use(authenticate);
const STRONG = 70; // score at or above this, on an eligible job, counts as a strong match

// GET /api/command-center — every number comes from a query on your own data; empty stays empty.
router.get('/', async (req: AuthRequest, res: Response, next) => {
  try {
    const uid = req.user!.id, now = new Date(), week = new Date(now.getTime() - 7 * 864e5), soon = new Date(now.getTime() + 14 * 864e5);
    const visible = { source: { notIn: ['MANUAL', 'DEMO'] } };
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const [row, newVerified, drafts, runsWaiting, apps, runs, roadmap, cfg, spend, callsToday, deadlines] = await Promise.all([
      prisma.candidateProfile.findUnique({ where: { userId: uid } }),
      prisma.job.count({ where: { ...visible, status: 'ACTIVE', firstSeenAt: { gte: week } } }),
      prisma.applicationDraft.findMany({ where: { userId: uid, status: 'DRAFT' }, select: { id: true, jobId: true, job: { select: { title: true, company: true } } }, take: 10, orderBy: { updatedAt: 'desc' } }),
      prisma.workflowRun.count({ where: { status: 'WAITING_APPROVAL', workflow: { userId: uid } } }),
      prisma.application.groupBy({ by: ['status'], where: { userId: uid }, _count: { _all: true } }),
      prisma.workflowRun.findMany({ where: { workflow: { userId: uid } }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, status: true, createdAt: true, workflow: { select: { name: true } } } }),
      prisma.roadmap.findFirst({ where: { userId: uid, graph: { not: undefined } }, orderBy: { createdAt: 'desc' }, select: { id: true, targetRole: true, graph: true, progress: true } }),
      prisma.aIConfig.findUnique({ where: { userId: uid } }),
      monthSpend(uid), prisma.lLMCall.count({ where: { userId: uid, cached: false, createdAt: { gte: dayStart } } }),
      prisma.application.findMany({ where: { userId: uid, status: { notIn: ['APPLIED', 'SHORTLISTED', 'PHONE_SCREEN', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN', 'FAILED'] }, job: { deadline: { gte: now, lte: soon } } }, select: { jobId: true, status: true, job: { select: { title: true, company: true, deadline: true } } }, take: 8 }),
    ]);

    let matches: { evaluated: number; eligible: number; potentially: number; strong: number } | null = null;
    if (row) {
      const profile = CandidateProfile.parse(row.data);
      const jobs = await prisma.job.findMany({ where: { ...visible, status: 'ACTIVE' }, orderBy: { postedAt: 'desc' }, take: 400 });
      let eligible = 0, potentially = 0, strong = 0;
      for (const j of jobs) { const m = evaluateMatch(profile, jobToFacts(j)); if (m.eligibility.status === 'ELIGIBLE') { eligible++; if ((m.score ?? 0) >= STRONG) strong++; } else if (m.eligibility.status === 'POTENTIALLY_ELIGIBLE') potentially++; }
      matches = { evaluated: jobs.length, eligible, potentially, strong };
    }
    const g = roadmap?.graph as unknown as GpsGraph | null;
    res.json({
      generatedAt: now.toISOString(), profile: { exists: !!row, confirmed: !!row?.confirmedAt },
      opportunities: { newVerifiedLast7Days: newVerified, matches, strongThreshold: STRONG, scope: 'Your latest 400 collected active listings, scored from your profile.' },
      awaitingApproval: { packages: drafts.map((d) => ({ draftId: d.id, jobId: d.jobId, title: d.job.title, company: d.job.company })), workflowRuns: runsWaiting },
      deadlines: deadlines.map((d) => ({ jobId: d.jobId, title: d.job.title, company: d.job.company, deadline: d.job.deadline, status: d.status })),
      pipeline: apps.map((a) => ({ status: a.status, count: a._count._all })),
      recentRuns: runs.map((r) => ({ id: r.id, workflow: r.workflow.name, status: r.status, at: r.createdAt })),
      learning: g ? { roadmapId: roadmap!.id, targetRole: roadmap!.targetRole, progress: roadmap!.progress, next: g.nodes.filter((n) => n.status === 'TODO').slice(0, 3).map((n) => ({ skill: n.skill, week: n.week, why: n.why })) } : null,
      ai: { configured: !!cfg?.encryptedKey, consent: !!cfg?.consentAt && cfg.consentProvider === cfg.provider, killSwitch: !!cfg?.killSwitch, monthSpendUsd: spend, monthlyBudgetUsd: cfg?.monthlyBudgetUsd ?? null, callsToday, dailyCallLimit: cfg?.dailyCallLimit ?? null },
    });
  } catch (e) { next(e); }
});

export default router;
