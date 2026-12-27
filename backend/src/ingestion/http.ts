import type { FetchContext } from './types.js';

export class FetchError extends Error {
  constructor(message: string, readonly status?: number, readonly retryable = false) { super(message); }
}

const lastCall = new Map<string, number>();
export const MIN_INTERVAL_MS = 400; // polite per-host spacing

async function throttle(host: string, ctx: FetchContext, now: () => number) {
  const wait = (lastCall.get(host) ?? 0) + MIN_INTERVAL_MS - now();
  if (wait > 0) await ctx.sleep(wait);
  lastCall.set(host, now());
}

/** GET JSON with per-host rate limiting, timeout, and retry with exponential backoff (honours Retry-After). */
export async function getJson(url: string, ctx: FetchContext, opts: { retries?: number; now?: () => number } = {}): Promise<unknown> {
  const retries = opts.retries ?? 3;
  const now = opts.now ?? Date.now;
  const host = new URL(url).host;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await throttle(host, ctx, now);
    try {
      const res = await ctx.fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'HireMapBot/1.0 (job aggregation; respects robots and rate limits)' }, signal: AbortSignal.timeout(20_000) });
      if (res.ok) return await res.json();
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable) throw new FetchError(`HTTP ${res.status} from ${host}`, res.status, false);
      const ra = Number(res.headers.get('retry-after'));
      lastErr = new FetchError(`HTTP ${res.status} from ${host}`, res.status, true);
      if (attempt < retries) await ctx.sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 60) * 1000 : 500 * 2 ** attempt);
    } catch (e) {
      if (e instanceof FetchError && !e.retryable) throw e;
      lastErr = e;
      if (attempt < retries) await ctx.sleep(500 * 2 ** attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new FetchError('request failed');
}
