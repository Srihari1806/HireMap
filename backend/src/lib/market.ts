import { canon } from './skills.js';

// Market intelligence computed ONLY from the listings HireMap has collected. Every figure carries its denominator,
// and `coverage` says what the data is, so nothing reads as a statement about the whole job market.

export interface MarketRow {
  company: string; location: string | null; employmentType: string | null; roleFamily: string | null; workMode: string | null;
  requiredSkills: string[]; status: string; source: string; firstSeenAt: Date; lastVerifiedAt: Date | null;
}
export interface Counted { name: string; count: number }
export interface Market {
  coverage: { listings: number; active: number; expired: number; companies: number; sources: Counted[]; newestFirstSeen: string | null; lastVerified: string | null; windowDays: number; note: string };
  skills: { skill: string; listings: number; sharePct: number }[]; skillsDenominator: number;
  roles: Counted[]; rolesUnclassified: number;
  locations: Counted[]; remote: number; locationUnknown: number;
  employers: (Counted & { newThisWeek: number })[];
  employment: Counted[];
  flow: { newLast7Days: number; expiredLast7Days: number };
}

const top = (m: Map<string, number>, n: number): Counted[] => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([name, count]) => ({ name, count }));
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const city = (l: string) => l.split(',')[0]!.trim();

export function computeMarket(rows: MarketRow[], now: Date, windowDays: number): Market {
  const week = now.getTime() - 7 * 864e5;
  const active = rows.filter((r) => r.status === 'ACTIVE');
  const sk = new Map<string, { n: number; names: Map<string, number> }>();
  let withSkills = 0;
  for (const r of active) {
    const set = new Set(r.requiredSkills.map((s) => s.trim()).filter(Boolean));
    if (!set.size) continue;
    withSkills++;
    for (const s of set) { const e = sk.get(canon(s)) ?? { n: 0, names: new Map() }; e.n++; bump(e.names, s); sk.set(canon(s), e); }
  }
  const roles = new Map<string, number>(), locs = new Map<string, number>(), emp = new Map<string, number>(), src = new Map<string, number>(), employmentTypes = new Map<string, number>();
  const newBy = new Map<string, number>();
  let unclassified = 0, remote = 0, locUnknown = 0;
  for (const r of active) {
    r.roleFamily ? bump(roles, r.roleFamily) : unclassified++;
    if (r.workMode === 'REMOTE') remote++;
    r.location?.trim() ? bump(locs, city(r.location)) : locUnknown++;
    bump(emp, r.company); bump(employmentTypes, r.employmentType ?? 'UNKNOWN');
    if (r.firstSeenAt.getTime() >= week) bump(newBy, r.company);
  }
  for (const r of rows) bump(src, r.source);
  const verified = rows.map((r) => r.lastVerifiedAt?.getTime() ?? 0), seen = rows.map((r) => r.firstSeenAt.getTime());
  return {
    coverage: {
      listings: rows.length, active: active.length, expired: rows.filter((r) => r.status === 'EXPIRED').length, companies: new Set(rows.map((r) => r.company)).size, sources: top(src, 10),
      newestFirstSeen: seen.length ? new Date(Math.max(...seen)).toISOString() : null, lastVerified: verified.length && Math.max(...verified) > 0 ? new Date(Math.max(...verified)).toISOString() : null, windowDays,
      note: 'Counts are from listings HireMap has collected from the company career boards in its registry. They are not a sample of the whole job market and say nothing about employers outside the registry.',
    },
    skills: [...sk.entries()].map(([, e]) => ({ skill: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0]![0], listings: e.n, sharePct: Math.round((e.n / withSkills) * 100) })).sort((a, b) => b.listings - a.listings || a.skill.localeCompare(b.skill)).slice(0, 25),
    skillsDenominator: withSkills, roles: top(roles, 12), rolesUnclassified: unclassified, locations: top(locs, 12), remote, locationUnknown: locUnknown,
    employers: top(emp, 15).map((e) => ({ ...e, newThisWeek: newBy.get(e.name) ?? 0 })), employment: top(employmentTypes, 8),
    flow: { newLast7Days: rows.filter((r) => r.firstSeenAt.getTime() >= week).length, expiredLast7Days: rows.filter((r) => r.status === 'EXPIRED' && (r.lastVerifiedAt?.getTime() ?? 0) >= week).length },
  };
}
