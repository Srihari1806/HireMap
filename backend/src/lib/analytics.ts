// First-party product analytics: the allowed events and the metrics derived from them. Pure, no database.

export const CLIENT_EVENTS = ['onboarding_completed', 'job_match_viewed'] as const;
export const SERVER_EVENTS = ['resume_uploaded', 'eligible_job_discovered', 'resume_version_created', 'application_prepared', 'change_decided', 'application_approved', 'application_outcome_recorded', 'roadmap_task_completed', 'agent_run_succeeded', 'agent_run_failed'] as const;
export type EventName = (typeof CLIENT_EVENTS)[number] | (typeof SERVER_EVENTS)[number];
export interface EventRow { name: string; at: Date; props: { jobId?: string; status?: string } }

const first = (ev: EventRow[], name: string) => ev.filter((e) => e.name === name).sort((a, b) => a.at.getTime() - b.at.getTime())[0];
const minutes = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60000);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2); };

export interface Metrics {
  events: number; timeToFirstEligibleJobMin: number | null; timeToFirstPackageMin: number | null; activated: boolean; activeDays: number; repeatUser: boolean;
  packagesPrepared: number; packagesApproved: number;
  prepToApprovalMedianMin: number | null; prepToApprovalSamples: number;
  workflow: { succeeded: number; failed: number; successRate: number | null };
  corrections: { decided: number; edited: number; rejected: number; correctionRatePct: number | null };
  notes: string[];
}
/** Metrics for ONE user from their own events. Null means "no data yet", never zero. */
export function computeMetrics(userCreatedAt: Date, ev: EventRow[]): Metrics {
  const elig = first(ev, 'eligible_job_discovered'), pkg = first(ev, 'application_prepared');
  const days = new Set(ev.map((e) => e.at.toISOString().slice(0, 10)));
  const created = new Map<string, Date>(); const dur: number[] = [];
  for (const e of [...ev].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const j = e.props.jobId; if (!j) continue;
    if (e.name === 'resume_version_created' && !created.has(j)) created.set(j, e.at);
    if (e.name === 'application_approved' && created.has(j)) { dur.push(minutes(created.get(j)!, e.at)); created.delete(j); }
  }
  const ok = ev.filter((e) => e.name === 'agent_run_succeeded').length, bad = ev.filter((e) => e.name === 'agent_run_failed').length;
  const dec = ev.filter((e) => e.name === 'change_decided'), edited = dec.filter((e) => e.props.status === 'EDITED').length, rejected = dec.filter((e) => e.props.status === 'REJECTED').length;
  return {
    events: ev.length, timeToFirstEligibleJobMin: elig ? minutes(userCreatedAt, elig.at) : null, timeToFirstPackageMin: pkg ? minutes(userCreatedAt, pkg.at) : null,
    activated: !!pkg, activeDays: days.size, repeatUser: days.size >= 2, packagesPrepared: new Set(ev.filter((e) => e.name === 'application_prepared').map((e) => e.props.jobId)).size,
    packagesApproved: new Set(ev.filter((e) => e.name === 'application_approved').map((e) => e.props.jobId)).size,
    prepToApprovalMedianMin: median(dur), prepToApprovalSamples: dur.length,
    workflow: { succeeded: ok, failed: bad, successRate: ok + bad ? Math.round((ok / (ok + bad)) * 100) : null },
    corrections: { decided: dec.length, edited, rejected, correctionRatePct: dec.length ? Math.round(((edited + rejected) / dec.length) * 100) : null },
    notes: [
      'Preparation time is the elapsed time between creating a tailored version and approving the package. It includes time you spent away, and there is no manual-preparation baseline, so it is not a comparison with doing it by hand.',
      'Correction rate = changes you edited or rejected out of changes you decided. It reflects your choices, not only AI quality.',
    ],
  };
}
