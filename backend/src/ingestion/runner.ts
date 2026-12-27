import { prisma } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import { ADAPTERS } from './adapters/index.js';
import { REGISTRY } from './registry.js';
import { prismaStore } from './prismaStore.js';
import { isDue, syncCompany, type RunResult } from './sync.js';
import type { AtsProvider, FetchContext } from './types.js';

const ctx: FetchContext = {
  fetchImpl: fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  log: (m, meta) => logger.warn(`ingest: ${m}`, meta),
};
const running = new Set<string>(); // per-process lock: one sync per company at a time
const FAILING_AFTER = 5;

export async function seedRegistry(): Promise<number> {
  for (const e of REGISTRY) {
    await prisma.company.upsert({
      where: { name: e.name }, update: { website: e.website, careerUrl: e.careerUrl, industry: e.industry },
      create: { ...e },
    });
  }
  return REGISTRY.length;
}

export async function syncOne(companyId: string, trigger: 'schedule' | 'manual'): Promise<RunResult | { skipped: string }> {
  if (running.has(companyId)) return { skipped: 'already running' };
  running.add(companyId);
  try {
    const c = await prisma.company.findUnique({ where: { id: companyId } });
    if (!c) return { skipped: 'not found' };
    if (c.status === 'PAUSED') return { skipped: 'paused' };
    const adapter = ADAPTERS[c.atsProvider as AtsProvider];
    if (!adapter) return { skipped: `no adapter for ${c.atsProvider}` };

    const run = await prisma.ingestionRun.create({ data: { companyId, status: 'RUNNING', trigger } });
    const now = new Date();
    const result = await syncCompany(prismaStore(new Map([[c.id, c.name]])), adapter, { id: c.id, name: c.name, atsProvider: c.atsProvider as AtsProvider, boardId: c.boardId }, ctx, now)
      .catch((e): RunResult => ({ status: 'FAILED', fetched: 0, created: 0, updated: 0, unchanged: 0, expired: 0, reactivated: 0, duplicates: 0, skipped: 0, error: String(e?.message ?? e).slice(0, 500) }));

    const ok = result.status !== 'FAILED';
    const active = await prisma.job.count({ where: { companyId, status: 'ACTIVE' } });
    const failures = ok ? 0 : c.consecutiveFailures + 1;
    await prisma.$transaction([
      prisma.ingestionRun.update({ where: { id: run.id }, data: {
        status: result.status, fetched: result.fetched, created: result.created, updated: result.updated, unchanged: result.unchanged,
        expired: result.expired, duplicates: result.duplicates, skipped: result.skipped, error: result.error, finishedAt: new Date() } }),
      prisma.company.update({ where: { id: companyId }, data: {
        lastSyncAt: now, ...(ok && { lastSuccessAt: now }), listingCount: active, lastError: result.error,
        consecutiveFailures: failures, status: failures >= FAILING_AFTER ? 'FAILING' : 'ACTIVE' } }),
    ]);
    return result;
  } finally {
    running.delete(companyId);
  }
}

/** Scheduler entry point: sync every company whose refresh interval has elapsed. FAILING boards back off 4x. */
export async function syncDue(): Promise<{ synced: number }> {
  const companies = await prisma.company.findMany({ where: { status: { in: ['ACTIVE', 'FAILING'] } } });
  let synced = 0;
  for (const c of companies) {
    const hours = c.status === 'FAILING' ? c.refreshHours * 4 : c.refreshHours;
    if (!isDue(c.lastSyncAt, hours)) continue;
    await syncOne(c.id, 'schedule');
    synced++;
  }
  return { synced };
}
