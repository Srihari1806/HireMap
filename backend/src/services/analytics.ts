import { prisma } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import type { EventName } from '../lib/analytics.js';

/** Fire-and-forget: analytics must never break or slow a user action. Props are limited to ids and short status words. */
export function track(userId: string, name: EventName, props: { jobId?: string; status?: string } = {}): void {
  void prisma.analyticsEvent.create({ data: { userId, name, props: { ...(props.jobId && { jobId: props.jobId }), ...(props.status && { status: props.status.slice(0, 24) }) } } })
    .catch((e: Error) => logger.warn(`analytics event ${name} dropped: ${e.message}`));
}
/** Record an event only the first time this user triggers it. */
export async function trackOnce(userId: string, name: EventName, props: { jobId?: string } = {}): Promise<void> {
  try { if (!(await prisma.analyticsEvent.findFirst({ where: { userId, name }, select: { id: true } }))) track(userId, name, props); } catch (e) { logger.warn(`analytics trackOnce failed: ${(e as Error).message}`); }
}
