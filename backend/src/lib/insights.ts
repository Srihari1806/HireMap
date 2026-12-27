import { CATEGORY_LABEL, type FitCategory } from './fit.js';

// Outcome insights. With few outcomes, any "pattern" is noise, so below MIN_RESOLVED the function returns counts only
// and says so. It never claims the fit estimate predicts results; it only reports how outcomes were distributed.

export const MIN_RESOLVED = 10;      // applications with a positive or negative outcome before patterns are shown
export const MIN_GROUP = 3;          // applications in a group before its rate is shown

export interface OutcomeRow { status: string; fitCategoryAtApply: string | null; outcomeReason: string | null; employmentType?: string | null }
const POSITIVE = new Set(['SHORTLISTED', 'PHONE_SCREEN', 'ASSESSMENT', 'INTERVIEW', 'OFFER']);
const SUBMITTED = new Set(['APPLIED', ...POSITIVE, 'REJECTED']);

const BUCKETS: [string, RegExp][] = [
  ['Experience gap', /experience|senior|years/i], ['Skills gap', /skill|tech|stack|knowledge/i], ['Eligibility (year, degree, CGPA)', /graduat|batch|degree|cgpa|eligib|year/i],
  ['Location or visa', /location|relocat|visa|sponsor|authori/i], ['Position filled or on hold', /filled|closed|hold|freeze|cancel/i], ['No response', /no response|ghost|silence|no reply/i],
];
export const bucketReason = (t: string): string => BUCKETS.find(([, re]) => re.test(t))?.[0] ?? 'Other';

export interface Insights {
  totals: { submitted: number; positive: number; rejected: number; pending: number; offers: number };
  resolved: number; sufficient: boolean; minResolved: number;
  byCategory: { category: string; label: string; applied: number; positive: number; positiveRate: number | null }[];
  rejectionReasons: { reason: string; count: number }[];
  suggestions: string[]; notes: string[];
}

export function computeInsights(rows: OutcomeRow[]): Insights {
  const sub = rows.filter((r) => SUBMITTED.has(r.status));
  const positive = sub.filter((r) => POSITIVE.has(r.status)).length;
  const rejected = sub.filter((r) => r.status === 'REJECTED').length;
  const resolved = positive + rejected;
  const sufficient = resolved >= MIN_RESOLVED;
  const cats = (Object.keys(CATEGORY_LABEL) as FitCategory[]).map((c) => {
    const g = sub.filter((r) => r.fitCategoryAtApply === c);
    const pos = g.filter((r) => POSITIVE.has(r.status)).length;
    return { category: c, label: CATEGORY_LABEL[c], applied: g.length, positive: pos, positiveRate: g.length >= MIN_GROUP ? Math.round((pos / g.length) * 100) : null };
  });
  const reasons = new Map<string, number>();
  for (const r of sub.filter((x) => x.status === 'REJECTED' && x.outcomeReason?.trim())) { const b = bucketReason(r.outcomeReason!); reasons.set(b, (reasons.get(b) ?? 0) + 1); }
  const rejectionReasons = [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);

  const notes: string[] = [], suggestions: string[] = [];
  if (!sufficient) notes.push(`${resolved} of ${MIN_RESOLVED} resolved outcomes recorded. HireMap shows counts only until then, because patterns from fewer applications are mostly chance.`);
  else {
    const strong = cats.find((c) => c.category === 'STRONG_FIT')!, low = cats.filter((c) => c.category === 'LOW_FIT' || c.category === 'STRETCH');
    const lowApplied = low.reduce((s, c) => s + c.applied, 0), lowPos = low.reduce((s, c) => s + c.positive, 0);
    if (strong.positiveRate != null && lowApplied >= MIN_GROUP) {
      const lowRate = Math.round((lowPos / lowApplied) * 100);
      suggestions.push(strong.positiveRate > lowRate
        ? `Applications HireMap rated Strong fit progressed ${strong.positiveRate}% of the time versus ${lowRate}% for Stretch and Low fit. This is a description of your ${resolved} resolved applications, not a guarantee.`
        : `Strong-fit applications progressed ${strong.positiveRate}% of the time versus ${lowRate}% for Stretch and Low fit, so the estimate is not separating your outcomes yet. Treat the scores with caution.`);
    }
    if (rejectionReasons[0] && rejectionReasons[0].count >= 2) suggestions.push(`"${rejectionReasons[0].reason}" is the most frequent recorded rejection reason (${rejectionReasons[0].count} times).`);
    if (!suggestions.length) notes.push('No clear pattern in the recorded outcomes yet.');
  }
  return { totals: { submitted: sub.length, positive, rejected, pending: sub.filter((r) => r.status === 'APPLIED').length, offers: sub.filter((r) => r.status === 'OFFER').length }, resolved, sufficient, minResolved: MIN_RESOLVED, byCategory: cats, rejectionReasons, suggestions, notes };
}
