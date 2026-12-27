import { z } from 'zod';

export const APPLICATION_STATUSES = [
  'DISCOVERED', 'SAVED', 'PREPARING', 'AWAITING_INFORMATION', 'AWAITING_APPROVAL', 'READY_TO_APPLY',
  'APPLIED', 'SHORTLISTED', 'PHONE_SCREEN', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN', 'FAILED',
] as const;
export type AppStatus = (typeof APPLICATION_STATUSES)[number];
export const statusSchema = z.enum(APPLICATION_STATUSES);

// Statuses that claim an external submission happened. They must never be set by automation without
// the user's confirmation (enforced when the execution agent lands in Sprint 5).
export const EXTERNAL_STATUSES: ReadonlySet<AppStatus> = new Set([
  'APPLIED', 'SHORTLISTED', 'PHONE_SCREEN', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED',
]);
