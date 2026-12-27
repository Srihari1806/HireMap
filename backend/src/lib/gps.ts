import { TRACKS } from './match.js';
import { canon, sameSkill } from './skills.js';

// Career GPS: a skill graph built from (a) what the collected listings ask for and (b) what the candidate evidences.
// Deterministic. Prerequisites and effort are a small curated table (original to HireMap); effort is a planning estimate, not measured.
// shortcut: no learning-resource links are included, because none have been verified; add a curated, checked list before showing any.

export type Level = 'FOUNDATION' | 'INTERMEDIATE' | 'ADVANCED';
export interface GpsNode {
  id: string; skill: string; level: Level; demand: number; listings: { id: string; title: string; company: string }[];
  prereqs: string[]; hours: number; week: number; status: 'TODO' | 'DONE'; why: string; practice: string; position: { x: number; y: number };
}
export interface GpsEdge { id: string; source: string; target: string }
export interface GpsGraph { nodes: GpsNode[]; edges: GpsEdge[]; basis: { listings: number; targetRole: string; weeklyHours: number; weeklyHoursAssumed: boolean }; truncated: number }

const PREREQ: Record<string, string[]> = {
  pandas: ['python'], numpy: ['python'], 'scikit-learn': ['python', 'machine learning'], 'machine learning': ['python', 'statistics'],
  'deep learning': ['machine learning'], pytorch: ['deep learning', 'python'], tensorflow: ['deep learning', 'python'], nlp: ['machine learning'],
  llm: ['python'], 'generative ai': ['llm'],
  react: ['javascript'], typescript: ['javascript'], 'node.js': ['javascript'], express: ['node.js'], 'next.js': ['react'], graphql: ['rest'],
  postgresql: ['sql'], mysql: ['sql'], looker: ['sql'], snowflake: ['sql'], bigquery: ['sql'], tableau: ['excel'], 'power bi': ['excel'],
  kubernetes: ['docker'], terraform: ['aws'], 'a/b testing': ['statistics'],
};
const HOURS: Record<string, number> = { sql: 25, python: 40, statistics: 30, excel: 15, javascript: 35, typescript: 15, react: 30, 'node.js': 25, docker: 12, git: 6, tableau: 15, 'power bi': 15, 'machine learning': 50, 'deep learning': 50, aws: 30, kubernetes: 30 };
const DEFAULT_HOURS = 20;

const key = canon;
const prereqsOf = (skill: string) => PREREQ[key(skill)] ?? [];

export interface GpsInput {
  have: string[]; jobs: { id: string; title: string; company: string; requiredSkills: string[] }[];
  targetRole: string; weeklyHours: number | null; done?: string[]; maxNodes?: number;
}

export function buildGps(inp: GpsInput): GpsGraph {
  const weekly = inp.weeklyHours && inp.weeklyHours > 0 ? inp.weeklyHours : 5;
  const have = (s: string) => inp.have.some((h) => sameSkill(h, s));
  const doneKeys = new Set((inp.done ?? []).map(key));

  // Demand per skill from real listings, keeping the most common display casing.
  const demand = new Map<string, { display: Map<string, number>; jobs: Map<string, GpsNode['listings'][number]> }>();
  for (const j of inp.jobs) for (const raw of new Set(j.requiredSkills.map((s) => s.trim()).filter(Boolean))) {
    const e = demand.get(key(raw)) ?? { display: new Map(), jobs: new Map() };
    e.display.set(raw, (e.display.get(raw) ?? 0) + 1); e.jobs.set(j.id, { id: j.id, title: j.title, company: j.company });
    demand.set(key(raw), e);
  }
  const name = (k: string) => { const e = demand.get(k); return e ? [...e.display.entries()].sort((a, b) => b[1] - a[1])[0]![0] : k; };

  const ranked = [...demand.entries()].filter(([k]) => !have(k) || false).sort((a, b) => b[1].jobs.size - a[1].jobs.size || a[0].localeCompare(b[0]));
  const maxNodes = inp.maxNodes ?? 14;
  const chosen = ranked.slice(0, maxNodes).map(([k]) => k);

  // Pull in prerequisites the candidate lacks, even if no listing names them.
  const all = new Set(chosen);
  const addPre = (k: string) => { for (const p of prereqsOf(k)) { if (!have(p) && !all.has(key(p))) { all.add(key(p)); addPre(key(p)); } } };
  chosen.forEach(addPre);

  // Level = depth in the prerequisite chain among nodes still to learn.
  const depth = (k: string, seen = new Set<string>()): number => seen.has(k) ? 0 : (seen.add(k), Math.max(0, ...prereqsOf(k).filter((p) => all.has(key(p))).map((p) => 1 + depth(key(p), seen))));
  const keys = [...all].sort((a, b) => depth(a) - depth(b) || (demand.get(b)?.jobs.size ?? 0) - (demand.get(a)?.jobs.size ?? 0) || a.localeCompare(b));

  const edges: GpsEdge[] = [];
  const dependents = new Map<string, string[]>();
  for (const k of keys) for (const p of prereqsOf(k)) if (all.has(key(p))) { edges.push({ id: `${key(p)}->${k}`, source: key(p), target: k }); dependents.set(key(p), [...(dependents.get(key(p)) ?? []), k]); }

  let cum = 0; const rowByDepth = new Map<number, number>();
  const nodes: GpsNode[] = keys.map((k) => {
    const d = depth(k), hours = HOURS[k] ?? DEFAULT_HOURS; cum += hours;
    const e = demand.get(k), n = e?.jobs.size ?? 0, row = rowByDepth.get(d) ?? 0; rowByDepth.set(d, row + 1);
    const deps = (dependents.get(k) ?? []).map(name);
    return {
      id: k, skill: name(k), level: d === 0 ? 'FOUNDATION' : d === 1 ? 'INTERMEDIATE' : 'ADVANCED', demand: n, listings: [...(e?.jobs.values() ?? [])].slice(0, 5),
      prereqs: prereqsOf(k).filter((p) => all.has(key(p))).map(key), hours, week: Math.ceil(cum / weekly), status: doneKeys.has(k) ? 'DONE' : 'TODO',
      why: [n ? `Required by ${n} of ${inp.jobs.length} collected listing(s)` : '', deps.length ? `${n ? 'also ' : ''}a prerequisite for ${deps.join(', ')}` : ''].filter(Boolean).join('; ') || 'Supports the skills above',
      practice: `Build or extend one small project that uses ${name(k)} and add it to your profile as evidence.`,
      position: { x: d * 280, y: row * 120 },
    };
  });
  return { nodes, edges, basis: { listings: inp.jobs.length, targetRole: inp.targetRole, weeklyHours: weekly, weeklyHoursAssumed: !(inp.weeklyHours && inp.weeklyHours > 0) }, truncated: Math.max(0, ranked.length - maxNodes) };
}

/** Keep completion marks when the graph is rebuilt after the profile or listings change. */
export const carryDone = (old: GpsNode[]): string[] => old.filter((n) => n.status === 'DONE').map((n) => n.id);

export interface TrackCompare { track: string; have: string[]; missing: string[]; coverage: number; unlocks: string[] }
/** Compare career tracks by the skills they list (curated list, not market data). `unlocks` = missing skills also needed by another track. */
export function compareTracks(have: string[], tracks: string[] = Object.keys(TRACKS)): TrackCompare[] {
  const rows = tracks.filter((t) => TRACKS[t]).map((t) => {
    const skills = TRACKS[t]!, h = skills.filter((s) => have.some((x) => sameSkill(x, s)));
    return { track: t, have: h, missing: skills.filter((s) => !h.includes(s)), coverage: Math.round((h.length / skills.length) * 100), unlocks: [] as string[] };
  });
  for (const r of rows) r.unlocks = r.missing.filter((m) => rows.some((o) => o !== r && o.missing.includes(m)));
  return rows.sort((a, b) => b.coverage - a.coverage);
}
