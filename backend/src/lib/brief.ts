// Daily career brief. Composed only from the user's own stored data. Job titles and company names come from external
// postings, so they are stripped of control characters and capped; the output is plain text (no markup to inject into).

export interface BriefOpportunity { title: string; company: string; score: number; category: string; blocked: boolean; deadline: Date | null; missing: string[]; applied: boolean }
export interface BriefApplication { title: string; company: string; status: string; appliedAt: Date | null; updatedAt: Date }
export interface BriefInput { now: Date; name: string | null; opportunities: BriefOpportunity[]; applications: BriefApplication[]; awaitingApproval: number }
export interface Brief { empty: boolean; subject: string; text: string; sections: { title: string; lines: string[] }[] }

const DAY = 86_400_000;
export const FOLLOW_UP_AFTER_DAYS = 7;
export const DEADLINE_WINDOW_DAYS = 7;
const clean = (s: string, n = 80) => s.replace(/[\u0000-\u001f\u007f<>`*_[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const days = (a: Date, b: Date) => Math.floor((a.getTime() - b.getTime()) / DAY);
const fmt = (d: Date) => d.toISOString().slice(0, 10);

export function composeBrief(i: BriefInput): Brief {
  const open = i.opportunities.filter((o) => !o.blocked && !o.applied);
  const top = open.filter((o) => o.category === 'STRONG_FIT' || o.category === 'WORTH_APPLYING').sort((a, b) => b.score - a.score).slice(0, 3);
  const sections: Brief['sections'] = [];

  if (top.length) sections.push({ title: 'Top opportunities to act on', lines: top.map((o) => `${clean(o.title)} at ${clean(o.company)}: fit ${o.score}/100 (${o.category.replace('_', ' ').toLowerCase()})${o.deadline ? `, apply by ${fmt(o.deadline)}` : ''}`) });

  const dl = open.filter((o) => o.deadline && days(o.deadline, i.now) >= 0 && days(o.deadline, i.now) <= DEADLINE_WINDOW_DAYS).sort((a, b) => a.deadline!.getTime() - b.deadline!.getTime()).slice(0, 5);
  if (dl.length) sections.push({ title: 'Deadlines in the next 7 days', lines: dl.map((o) => `${clean(o.title)} at ${clean(o.company)}: ${fmt(o.deadline!)} (${days(o.deadline!, i.now)} days left)`) });

  const pending: string[] = [];
  if (i.awaitingApproval > 0) pending.push(`${i.awaitingApproval} application package${i.awaitingApproval === 1 ? '' : 's'} waiting for your review and approval.`);
  for (const a of i.applications.filter((x) => x.status === 'APPLIED' && days(i.now, x.appliedAt ?? x.updatedAt) >= FOLLOW_UP_AFTER_DAYS).slice(0, 3)) {
    pending.push(`${clean(a.title)} at ${clean(a.company)}: applied ${days(i.now, a.appliedAt ?? a.updatedAt)} days ago with no update. Consider a short, polite follow-up.`);
  }
  if (pending.length) sections.push({ title: 'Pending', lines: pending });

  const prep: string[] = [];
  for (const a of i.applications.filter((x) => x.status === 'INTERVIEW' || x.status === 'PHONE_SCREEN' || x.status === 'ASSESSMENT').slice(0, 3)) prep.push(`${clean(a.title)} at ${clean(a.company)} (${a.status.replace('_', ' ').toLowerCase()}): review the role's required skills and your project walkthroughs.`);
  const gap = top.find((o) => o.missing.length);
  if (gap) prep.push(`Closest opportunity, ${clean(gap.title)}, asks for ${gap.missing.slice(0, 3).map((m) => clean(m, 30)).join(', ')} which is not in your profile. Spend today's learning time there, or skip the role.`);
  if (prep.length) sections.push({ title: 'Prepare', lines: prep });

  const empty = sections.length === 0;
  const hello = i.name ? `Good morning ${clean(i.name, 40)}.` : 'Good morning.';
  const text = empty ? `${hello} Nothing needs your attention today.` : [hello, ...sections.map((s) => `${s.title}\n${s.lines.map((l) => `- ${l}`).join('\n')}`)].join('\n\n');
  return { empty, subject: `HireMap daily brief ${fmt(i.now)}`, text, sections };
}
