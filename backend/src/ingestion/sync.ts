import { dedupeBatch } from './dedupe.js';
import { normalize } from './normalize.js';
import type { AtsProvider, FetchContext, NormalizedJob, SourceAdapter } from './types.js';

export interface CompanyRef { id: string; name: string; atsProvider: AtsProvider; boardId: string }
export type ExistingJob = { id: string; contentHash: string | null; status: string; lastVerifiedAt?: Date | null };
export type RunStatus = 'SUCCESS' | 'PARTIAL' | 'FAILED';
export interface RunResult {
  status: RunStatus; fetched: number; created: number; updated: number; unchanged: number;
  expired: number; reactivated: number; duplicates: number; skipped: number; error: string | null;
}

/** Persistence port. Implemented by Prisma in production and by a Map in tests. */
export interface IngestStore {
  existing(companyId: string): Promise<Map<string, ExistingJob>>;
  insert(companyId: string, job: NormalizedJob, now: Date): Promise<'created' | 'duplicate'>;
  update(id: string, job: NormalizedJob, now: Date): Promise<void>;
  touch(ids: string[], now: Date, reactivate: boolean): Promise<void>;
  expire(ids: string[], now: Date): Promise<void>;
}

/** A listing must be absent from a complete fetch AND unverified for this long before it is expired (avoids flapping on a bad fetch). */
export const EXPIRY_GRACE_HOURS = 24;

const EMPTY: RunResult = { status: 'FAILED', fetched: 0, created: 0, updated: 0, unchanged: 0, expired: 0, reactivated: 0, duplicates: 0, skipped: 0, error: null };

/**
 * One idempotent sync of one company board. Running it twice on unchanged data creates nothing.
 * Listings are only expired after a *complete, trustworthy* fetch — a failed or suspiciously empty fetch never expires anything.
 */
export async function syncCompany(store: IngestStore, adapter: SourceAdapter, c: CompanyRef, ctx: FetchContext, now = new Date(), opts: { graceHours?: number } = {}): Promise<RunResult> {
  const graceMs = (opts.graceHours ?? EXPIRY_GRACE_HOURS) * 3_600_000;
  const r: RunResult = { ...EMPTY };
  let raws;
  try {
    raws = await adapter.fetchAll(c.boardId, ctx);
  } catch (e) {
    return { ...r, error: (e as Error).message.slice(0, 500) };
  }
  r.fetched = raws.length;

  const normalized: NormalizedJob[] = [];
  for (const raw of raws) {
    try { normalized.push(normalize(raw, adapter.provider, c.name)); } catch { r.skipped++; }
  }
  const { unique, duplicates } = dedupeBatch(normalized);
  r.duplicates = duplicates;

  const existing = await store.existing(c.id);
  const seen = new Set<string>();
  const touchIds: string[] = [], reactivateIds: string[] = [];
  for (const j of unique) {
    seen.add(j.externalId);
    const prev = existing.get(j.externalId);
    if (!prev) {
      if ((await store.insert(c.id, j, now)) === 'created') r.created++; else r.duplicates++;
    } else if (prev.contentHash !== j.contentHash) {
      await store.update(prev.id, j, now); r.updated++;
      if (prev.status !== 'ACTIVE') r.reactivated++;
    } else {
      r.unchanged++;
      (prev.status === 'ACTIVE' ? touchIds : reactivateIds).push(prev.id);
      if (prev.status !== 'ACTIVE') r.reactivated++;
    }
  }
  await store.touch(touchIds, now, false);
  await store.touch(reactivateIds, now, true);

  const activeMissing = [...existing.entries()]
    .filter(([ext, e]) => !seen.has(ext) && e.status === 'ACTIVE' && (!e.lastVerifiedAt || now.getTime() - e.lastVerifiedAt.getTime() >= graceMs))
    .map(([, e]) => e.id);
  const parseFailureRate = raws.length ? r.skipped / raws.length : 0;
  const suspiciousEmpty = raws.length === 0 && [...existing.values()].some((e) => e.status === 'ACTIVE');
  if (suspiciousEmpty || parseFailureRate > 0.5) {
    r.status = 'PARTIAL';
    r.error = suspiciousEmpty ? 'Board returned no listings but active ones exist; expiry skipped' : 'More than half of the listings failed to parse; expiry skipped';
  } else {
    await store.expire(activeMissing, now);
    r.expired = activeMissing.length;
    r.status = r.skipped > 0 ? 'PARTIAL' : 'SUCCESS';
    if (r.skipped > 0) r.error = `${r.skipped} listing(s) could not be parsed`;
  }
  return r;
}

export const isDue = (lastSyncAt: Date | null, refreshHours: number, now = new Date()) =>
  !lastSyncAt || now.getTime() - lastSyncAt.getTime() >= refreshHours * 3_600_000;
