import { z } from 'zod';
import { prisma } from '../utils/database.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';
import { skillMatch } from './intelligenceService.js';
import { TaskBudget } from './llm.js';
import { track } from './analytics.js';
import { aiCoverLetter } from './prepare.js';
import { CandidateProfile } from '../lib/candidate.js';
import { checkEligibility, jobToFacts } from '../lib/eligibility.js';
import { evaluateMatch } from '../lib/match.js';
import { buildBaseDoc, proposeDeterministic } from '../lib/tailor.js';
import { draftsLeft, transition, withRetry, type RunAction, type RunStatus } from '../lib/workflow.js';

// ── Graph shape (same as React Flow's nodes/edges so the Studio can store it as-is) ──
export const NODE_TYPES = ['trigger', 'discover', 'match', 'filter', 'draft', 'approval', 'track', 'notify'] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const graphSchema = z.object({
  nodes: z.array(z.object({
    id: z.string().min(1).max(64),
    type: z.enum(NODE_TYPES),
    position: z.object({ x: z.number(), y: z.number() }),
    data: z.object({ label: z.string().max(80).optional(), config: z.record(z.unknown()).default({}) }).passthrough(),
  })).max(50),
  edges: z.array(z.object({
    id: z.string().min(1).max(130),
    source: z.string(),
    target: z.string(),
    sourceHandle: z.string().nullish(),
  })).max(100),
});
export type Graph = z.infer<typeof graphSchema>;
type GNode = Graph['nodes'][number];

export const SCHEDULES: Record<string, number> = { hourly: 60, daily: 1440, weekly: 10080 }; // minutes
const MAX_STEPS = 60;
const MAX_DRAFTS = 10;

interface JobLite {
  id: string; title: string; company: string; type: string; location: string;
  source: string; sourceUrl: string; postedAt: string; requiredSkills: string[]; score?: number; missing?: string[];
}
interface Ctx { jobs: JobLite[]; drafts: { jobId: string; kind: string; text: string }[]; queue?: string[]; seen?: string[]; retries?: number }
interface LogEntry { at: string; node: string; type: string; msg: string; attempt?: number; ms?: number }
const active = new Set<string>(); // shortcut: in-process guard, correct for a single server instance; use a DB lease (or pg-boss) before running several.

export async function audit(userId: string, action: string, detail: Record<string, unknown> = {}) {
  await prisma.auditLog.create({ data: { userId, action, detail: detail as never } });
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

// ── Node handlers: return the output handle to follow ('pass'/'empty' for filter, otherwise all edges) ──
async function runNode(node: GNode, ctx: Ctx, userId: string, log: (m: string) => void): Promise<string | null> {
  const cfg = node.data.config ?? {};
  switch (node.type) {
    case 'trigger':
      return null;

    case 'discover': {
      const keywords = str(cfg.keywords);
      const maxAgeDays = num(cfg.maxAgeDays, 30);
      const now = new Date();
      const where = {
        active: true,
        postedAt: { gte: new Date(now.getTime() - maxAgeDays * 864e5) },
        ...(str(cfg.type) && { type: str(cfg.type) }),
        ...(cfg.remoteOnly === true && { remote: true }),
        ...(keywords && {
          OR: keywords.split(',').map((k) => k.trim()).filter(Boolean).flatMap((k) => [
            { title: { contains: k, mode: 'insensitive' as const } },
            { requiredSkills: { has: k } },
          ]),
        }),
      };
      const found = await prisma.job.findMany({ where, orderBy: { postedAt: 'desc' }, take: Math.min(num(cfg.limit, 25), 100) });
      const tracked = new Set((await prisma.application.findMany({
        where: { userId, jobId: { in: found.map((j) => j.id) } }, select: { jobId: true },
      })).map((a) => a.jobId));
      const expired = found.filter((j) => j.deadline && j.deadline < now);
      ctx.jobs = found
        .filter((j) => !tracked.has(j.id) && !(j.deadline && j.deadline < now))
        .map((j) => ({
          id: j.id, title: j.title, company: j.company, type: j.type, location: j.location,
          source: j.source, sourceUrl: j.sourceUrl, postedAt: j.postedAt.toISOString(), requiredSkills: j.requiredSkills,
        }));
      const soon = ctx.jobs.filter((j) => { const d = found.find((f) => f.id === j.id)?.deadline; return d && d.getTime() - now.getTime() < 7 * 864e5; }).length;
      log(`Found ${found.length} listings: ${ctx.jobs.length} new, ${tracked.size} already tracked, ${expired.length} expired (skipped)${soon ? `; ${soon} close within 7 days` : ''}`);
      return null;
    }

    case 'match': {
      const row = await prisma.candidateProfile.findUnique({ where: { userId } });
      if (row?.confirmedAt) {
        // Eligibility firewall first: an ineligible job is dropped no matter how well the skills fit.
        const profile = CandidateProfile.parse(row.data);
        const rows = await prisma.job.findMany({ where: { id: { in: ctx.jobs.map((j) => j.id) } } });
        const byId = new Map(rows.map((r) => [r.id, r]));
        const kept: JobLite[] = []; let out = 0, unknown = 0;
        for (const j of ctx.jobs) {
          const r = byId.get(j.id); if (!r) continue;
          const m = evaluateMatch(profile, jobToFacts(r));
          if (m.eligibility.status === 'INELIGIBLE') { out++; continue; }
          if (m.eligibility.status === 'INSUFFICIENT_INFORMATION') unknown++;
          if (m.score == null) continue; // no readable skills: cannot be scored, so it is not recommended
          kept.push({ ...j, score: m.score, missing: [] });
        }
        ctx.jobs = kept.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
        log(`Eligibility firewall removed ${out} ineligible job(s); ${unknown} kept with insufficient information; ${ctx.jobs.length} scored from your confirmed profile`);
        return null;
      }
      log('No confirmed candidate profile: eligibility was NOT checked. Scoring by the skills on your account only. Confirm your profile for real eligibility checks.');
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { skills: true } });
      for (const j of ctx.jobs) {
        const m = skillMatch(user.skills, j.requiredSkills);
        j.score = Math.round(m.coverage);
        j.missing = m.missing;
      }
      ctx.jobs.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      return null;
    }

    case 'filter': {
      const min = num(cfg.minScore, 60);
      ctx.jobs = ctx.jobs.filter((j) => (j.score ?? 0) >= min).slice(0, num(cfg.max, 5));
      log(`${ctx.jobs.length} jobs at or above ${min}% match`);
      return ctx.jobs.length ? 'pass' : 'empty';
    }

    case 'draft': {
      // Prepares an application package per job: a rule-based tailored resume version plus an optional AI cover letter.
      // Idempotent (one draft per user+job, never overwritten) and capped per day, so retries and re-runs cannot pile up drafts.
      const row = await prisma.candidateProfile.findUnique({ where: { userId } });
      if (!row?.confirmedAt) { log('Skipped: confirm your candidate profile before packages can be prepared.'); return null; }
      const profile = CandidateProfile.parse(row.data);
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true } });
      const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
      const cap = Math.min(num(cfg.maxPerDay, 5), MAX_DRAFTS);
      let left = Math.min(draftsLeft(cap, await prisma.applicationDraft.count({ where: { userId, createdAt: { gte: dayStart } } })), num(cfg.max, 3));
      const wantCover = cfg.coverLetter !== false;
      const task = new TaskBudget((await prisma.aIConfig.findUnique({ where: { userId }, select: { maxCallsPerTask: true } }))?.maxCallsPerTask ?? 6);
      let made = 0, existing = 0, covers = 0, coverSkipped = '';
      for (const j of ctx.jobs) {
        if (left <= 0) break;
        if (await prisma.applicationDraft.findUnique({ where: { userId_jobId: { userId, jobId: j.id } } })) { existing++; continue; }
        const jobRow = await prisma.job.findUnique({ where: { id: j.id } });
        if (!jobRow) continue;
        const facts = jobToFacts(jobRow), base = buildBaseDoc(profile, user);
        const changes = proposeDeterministic(base, profile, facts);
        const rv = await prisma.resumeVersion.create({ data: { userId, jobId: j.id, label: `${j.company} — ${j.title}`.slice(0, 160), baseResumeId: row.sourceResumeId, profileVersion: row.version, doc: base as never, changes: changes as never, usedAi: false } });
        let coverLetter: string | null = null;
        if (wantCover && !coverSkipped) {
          try { coverLetter = (await aiCoverLetter(userId, profile, user.name, facts, task)).text; covers++; }
          catch (e) { coverSkipped = e instanceof AppError ? e.message : 'AI unavailable'; } // package is still useful without it
        }
        const { count } = await prisma.applicationDraft.createMany({ data: [{ userId, jobId: j.id, resumeVersionId: rv.id, coverLetter, screening: [] as never, status: 'DRAFT' }], skipDuplicates: true });
        if (count) { made++; left--; ctx.drafts.push({ jobId: j.id, kind: 'package', text: rv.id }); }
      }
      log(`Prepared ${made} application package(s) (${covers} with an AI cover letter); ${existing} already existed and were left untouched${left <= 0 ? '; daily draft limit reached' : ''}${coverSkipped ? `; cover letters skipped: ${coverSkipped}` : ''}. Resume changes are proposals: you approve each one in the workspace.`);
      return null;
    }

    case 'track': {
      const { count } = await prisma.application.createMany({
        data: ctx.jobs.map((j) => ({
          userId, jobId: j.id, status: 'SAVED',
          notes: `Prepared by Autopilot. Apply at the original listing: ${j.sourceUrl}`,
        })),
        skipDuplicates: true,
      });
      await audit(userId, 'autopilot.applications.tracked', { jobIds: ctx.jobs.map((j) => j.id), created: count });
      log(`Added ${count} jobs to your tracker as SAVED (HireMap never submits applications for you — apply via the original links)`);
      return null;
    }

    case 'notify':
      log(str(cfg.message) || `Run summary: ${ctx.jobs.length} jobs, ${ctx.drafts.length} drafts`);
      return null;

    case 'approval':
      return null; // handled by the executor
  }
}

/** Walk the graph. The queue is saved after every node, so a pause, failure or server restart resumes at the exact node. */
async function execute(runId: string, skipApprovalAt?: string) {
  if (active.has(runId)) return;
  active.add(runId);
  try {
    const run = await prisma.workflowRun.findUniqueOrThrow({ where: { id: runId }, include: { workflow: true } });
    const { userId } = run.workflow;
    const graph = graphSchema.parse(run.workflow.graph);
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const ctx = run.context as unknown as Ctx;
    const logs = run.log as unknown as LogEntry[];
    ctx.queue ??= graph.nodes.filter((n) => n.type === 'trigger').map((n) => n.id);
    const seen = new Set(ctx.seen ?? []);
    const save = (data: Record<string, unknown>) => {
      ctx.seen = [...seen];
      return prisma.workflowRun.update({ where: { id: runId }, data: { context: ctx as never, log: logs as never, ...data } });
    };
    let steps = seen.size;

    try {
      while (ctx.queue.length) {
        const id = ctx.queue[0]!;
        const node = byId.get(id);
        if (!node || seen.has(id)) { ctx.queue.shift(); continue; }

        const cur = await prisma.workflowRun.findUnique({ where: { id: runId }, select: { status: true } });
        if (!cur || cur.status !== 'RUNNING') { await save({}); return; } // paused or cancelled between steps
        if (++steps > MAX_STEPS) throw new Error('Step limit reached');

        const cfg = await prisma.aIConfig.findUnique({ where: { userId }, select: { killSwitch: true } });
        if (cfg?.killSwitch) {
          logs.push({ at: new Date().toISOString(), node: id, type: node.type, msg: 'Emergency stop is on — run halted' });
          await save({ status: 'STOPPED', finishedAt: new Date() });
          return;
        }

        if (node.type === 'approval' && id !== skipApprovalAt) {
          logs.push({ at: new Date().toISOString(), node: id, type: node.type, msg: `Waiting for your approval: ${ctx.jobs.length} jobs, ${ctx.drafts.length} drafts` });
          await save({ status: 'WAITING_APPROVAL', pendingNode: id });
          return;
        }

        const t0 = Date.now(); let attempts = 1;
        const entryStart = logs.length;
        const log = (msg: string) => logs.push({ at: new Date().toISOString(), node: id, type: node.type, msg });
        let handle: string | null;
        try {
          const r = await withRetry(() => runNode(node, ctx, userId, log));
          handle = r.value; attempts = r.attempts.length;
        } catch (e) {
          const att = (e as { attempts?: unknown[] }).attempts?.length ?? 1;
          logs.push({ at: new Date().toISOString(), node: id, type: 'error', msg: `${(e as Error).message} (after ${att} attempt${att > 1 ? 's' : ''})`, attempt: att, ms: Date.now() - t0 });
          await save({ status: 'FAILED', finishedAt: new Date() }); // queue still holds this node, so Retry resumes here
          track(userId, 'agent_run_failed');
          return;
        }
        for (let i = entryStart; i < logs.length; i++) { logs[i]!.attempt = attempts; logs[i]!.ms = Date.now() - t0; }
        seen.add(id); ctx.queue.shift();
        for (const e of graph.edges) {
          if (e.source === id && (!e.sourceHandle || !handle || e.sourceHandle === handle)) ctx.queue.push(e.target);
        }
        await save({});
      }
      await save({ status: 'DONE', pendingNode: null, finishedAt: new Date() });
      track(userId, 'agent_run_succeeded');
    } catch (err) {
      logs.push({ at: new Date().toISOString(), node: '-', type: 'error', msg: (err as Error).message });
      await save({ status: 'FAILED', finishedAt: new Date() });
    }
  } finally { active.delete(runId); }
}

export async function startRun(workflowId: string, userId: string, trigger: 'manual' | 'schedule') {
  const wf = await prisma.workflow.findFirst({ where: { id: workflowId, userId } });
  if (!wf) throw new AppError('Workflow not found', 404);
  const cfg = await prisma.aIConfig.findUnique({ where: { userId } });
  if (cfg?.killSwitch) throw new AppError('Emergency stop is on — turn it off to run workflows', 423);

  const recent = await prisma.workflowRun.count({
    where: { workflow: { userId }, createdAt: { gte: new Date(Date.now() - 3600e3) } },
  });
  if (recent >= (cfg?.maxRunsPerHour ?? 4)) throw new AppError('Hourly run limit reached', 429);

  const graph = graphSchema.parse(wf.graph);
  const starts = graph.nodes.filter((n) => n.type === 'trigger').map((n) => n.id);
  if (!starts.length) throw new AppError('Add a trigger node first', 400);

  const run = await prisma.workflowRun.create({
    data: { workflowId, trigger, context: { jobs: [], drafts: [], queue: starts, seen: [] }, log: [] },
  });
  await prisma.workflow.update({ where: { id: workflowId }, data: { lastRunAt: new Date() } });
  await audit(userId, 'autopilot.run.started', { workflowId, runId: run.id, trigger });
  // shortcut: in-process background run; a server restart mid-run leaves it RUNNING. Move to a job queue when scaling past one instance.
  void execute(run.id);
  return run;
}

export async function decide(runId: string, userId: string, approve: boolean) {
  const run = await prisma.workflowRun.findFirst({ where: { id: runId, workflow: { userId } } });
  if (!run) throw new AppError('Run not found', 404);
  if (run.status !== 'WAITING_APPROVAL' || !run.pendingNode) throw new AppError('Run is not waiting for approval', 409);
  // Conditional update so a double click can't resume the run twice
  const { count } = await prisma.workflowRun.updateMany({
    where: { id: runId, status: 'WAITING_APPROVAL' },
    data: approve ? { status: 'RUNNING', pendingNode: null } : { status: 'REJECTED', finishedAt: new Date() },
  });
  if (!count) throw new AppError('Run is not waiting for approval', 409);
  await audit(userId, approve ? 'autopilot.run.approved' : 'autopilot.run.rejected', { runId });
  if (approve) void execute(runId, run.pendingNode);
  return { ...run, status: approve ? 'RUNNING' : 'REJECTED' };
}

/** Called by cron: start due scheduled workflows. */
export async function tickScheduler() {
  const wfs = await prisma.workflow.findMany({ where: { enabled: true, schedule: { in: Object.keys(SCHEDULES) } } });
  for (const wf of wfs) {
    const due = !wf.lastRunAt || Date.now() - wf.lastRunAt.getTime() >= SCHEDULES[wf.schedule] * 60e3;
    if (!due) continue;
    const waiting = await prisma.workflowRun.count({ where: { workflowId: wf.id, status: { in: ['RUNNING', 'PAUSED', 'WAITING_APPROVAL'] } } });
    if (waiting) continue; // don't pile up runs while one awaits approval
    await startRun(wf.id, wf.userId, 'schedule').catch((e) => logger.warn(`Scheduled run skipped for ${wf.id}: ${e.message}`));
  }
}

/** Pause, resume, cancel or retry a run. Status changes go through `transition`, with a conditional update so double clicks are safe. */
export async function control(runId: string, userId: string, action: 'pause' | 'resume' | 'cancel' | 'retry') {
  const run = await prisma.workflowRun.findFirst({ where: { id: runId, workflow: { userId } } });
  if (!run) throw new AppError('Run not found', 404);
  const from = run.status as RunStatus;
  const to = transition(from, action as RunAction);
  const ctx = run.context as unknown as Ctx;
  if (action === 'retry') {
    if ((ctx.retries ?? 0) >= 3) throw new AppError('This run has already been retried 3 times. Start a new run.', 409);
    const cfg = await prisma.aIConfig.findUnique({ where: { userId }, select: { killSwitch: true } });
    if (cfg?.killSwitch) throw new AppError('Emergency stop is on', 423);
  }
  const { count } = await prisma.workflowRun.updateMany({
    where: { id: runId, status: from },
    data: { status: to, ...(to === 'CANCELLED' && { finishedAt: new Date() }), ...(action === 'retry' && { finishedAt: null, context: { ...ctx, retries: (ctx.retries ?? 0) + 1 } as never }) },
  });
  if (!count) throw new AppError('The run changed state; refresh and try again', 409);
  await audit(userId, `autopilot.run.${action}`, { runId });
  if (action === 'resume' || action === 'retry') void execute(runId);
  return { id: runId, status: to };
}

/** On boot: runs left RUNNING by a restart continue from their saved queue. Safe because every node is idempotent. */
export async function recoverRuns() {
  const runs = await prisma.workflowRun.findMany({ where: { status: 'RUNNING' }, select: { id: true } });
  for (const r of runs) void execute(r.id);
  return runs.length;
}

// ── Prebuilt workflows ──
function pipeline(discover: Record<string, unknown>, minScore: number, draftKind: 'cover_letter' | 'outreach'): Graph {
  const steps: [NodeType, string, Record<string, unknown>][] = [
    ['trigger', 'Schedule', {}],
    ['discover', 'Discover jobs', discover],
    ['match', 'Match resume skills', {}],
    ['filter', 'Eligibility filter', { minScore, max: 5 }],
    ['draft', 'Prepare application packages', { max: 3, maxPerDay: 5, coverLetter: draftKind !== 'outreach' }],
    ['approval', 'Your approval', {}],
    ['track', 'Add to tracker', {}],
    ['notify', 'Summary', {}],
  ];
  const nodes = steps.map(([type, label, config], i) => ({
    id: `n${i + 1}`, type, position: { x: 40 + i * 230, y: 120 }, data: { label, config },
  }));
  const edges = nodes.slice(1).map((n, i) => ({
    id: `e${i + 1}`, source: nodes[i].id, target: n.id, sourceHandle: nodes[i].type === 'filter' ? 'pass' : null,
  }));
  nodes.push({ id: 'n9', type: 'notify', position: { x: 40 + 4 * 230, y: 300 }, data: { label: 'No matches', config: { message: 'No jobs passed the filter this time — check your roadmap for skill gaps.' } } });
  edges.push({ id: 'e9', source: 'n4', target: 'n9', sourceHandle: 'empty' });
  return { nodes, edges };
}

export const TEMPLATES: Record<string, { name: string; description: string; schedule: string; graph: Graph }> = {
  student: {
    name: 'Student internships', description: 'Daily internship scan, 50%+ skill match, cover letters, you approve.',
    schedule: 'daily', graph: pipeline({ type: 'INTERNSHIP', maxAgeDays: 21 }, 50, 'cover_letter'),
  },
  fresh_graduate: {
    name: 'Fresh graduate', description: 'Daily full-time roles, 60%+ match, cover letters, you approve.',
    schedule: 'daily', graph: pipeline({ type: 'FULL_TIME', maxAgeDays: 21 }, 60, 'cover_letter'),
  },
  experienced: {
    name: 'Experienced professional', description: 'Weekly scan for strong (75%+) matches with short outreach drafts.',
    schedule: 'weekly', graph: pipeline({ type: 'FULL_TIME', maxAgeDays: 30 }, 75, 'outreach'),
  },
  career_switcher: {
    name: 'Career switcher', description: 'Weekly scan by target keywords with a lower bar (40%), cover letters that stay honest about gaps.',
    schedule: 'weekly', graph: pipeline({ keywords: '', maxAgeDays: 30 }, 40, 'cover_letter'),
  },
};
