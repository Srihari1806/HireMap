import type { NormalizedJob } from './types.js';

/** Collapse duplicates inside one fetched batch: same (source, externalId) or same canonical URL. Last write wins. */
export function dedupeBatch(jobs: NormalizedJob[]): { unique: NormalizedJob[]; duplicates: number } {
  const byKey = new Map<string, NormalizedJob>();
  for (const j of jobs) byKey.set(`${j.source}:${j.externalId}`, j);
  const byUrl = new Map<string, NormalizedJob>();
  for (const j of byKey.values()) byUrl.set(j.canonicalUrl, j);
  const unique = [...byUrl.values()];
  return { unique, duplicates: jobs.length - unique.length };
}
