// Pure rules for the workflow runner: state transitions, retry policy, daily draft cap. No database here so they are testable.
import { AppError } from '../middleware/errorHandler.js';

export type RunStatus = 'RUNNING' | 'PAUSED' | 'WAITING_APPROVAL' | 'DONE' | 'FAILED' | 'STOPPED' | 'REJECTED' | 'CANCELLED';
export type RunAction = 'pause' | 'resume' | 'cancel' | 'retry' | 'approve' | 'reject';

const NEXT: Record<RunAction, Partial<Record<RunStatus, RunStatus>>> = {
  pause: { RUNNING: 'PAUSED' },
  resume: { PAUSED: 'RUNNING' },
  cancel: { RUNNING: 'CANCELLED', PAUSED: 'CANCELLED', WAITING_APPROVAL: 'CANCELLED', FAILED: 'CANCELLED' },
  retry: { FAILED: 'RUNNING' },
  approve: { WAITING_APPROVAL: 'RUNNING' },
  reject: { WAITING_APPROVAL: 'REJECTED' },
};
export const TERMINAL: RunStatus[] = ['DONE', 'STOPPED', 'REJECTED', 'CANCELLED'];

/** The only way a run's status changes. Throws 409 for an action that makes no sense in the current state. */
export function transition(status: RunStatus, action: RunAction): RunStatus {
  const to = NEXT[action][status];
  if (!to) throw new AppError(`Cannot ${action} a run that is ${status.toLowerCase().replace('_', ' ')}`, 409);
  return to;
}

/** Errors worth retrying: network/provider hiccups. Never policy refusals (consent, budget, limits, validation). */
export function isTransient(e: unknown): boolean {
  if (e instanceof AppError) return [500, 503, 504].includes(e.statusCode);
  return /ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|timeout/i.test(e instanceof Error ? e.message : '');
}

export interface Attempt { attempt: number; ok: boolean; error?: string }
/** Run `fn` up to `max` times with backoff, retrying only transient errors. `sleep` is injected for tests. */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: { max?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<{ value: T; attempts: Attempt[] }> {
  const max = opts.max ?? 3, sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const attempts: Attempt[] = [];
  for (let n = 1; ; n++) {
    try { const value = await fn(n); attempts.push({ attempt: n, ok: true }); return { value, attempts }; }
    catch (e) {
      attempts.push({ attempt: n, ok: false, error: (e as Error).message.slice(0, 200) });
      if (n >= max || !isTransient(e)) throw Object.assign(e instanceof Error ? e : new Error(String(e)), { attempts });
      await sleep(500 * 2 ** (n - 1));
    }
  }
}

/** How many more drafts a run may create today. */
export const draftsLeft = (cap: number, createdToday: number) => Math.max(0, cap - createdToday);
