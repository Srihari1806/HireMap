import { counts, hasSkill, type CandidateProfile, type Source } from './candidate.js';
import type { JobFacts } from './eligibility.js';
import { checkEligibility } from './eligibility.js';
import { canon, sameSkill } from './skills.js';

// Evidence mapping: for every major requirement, the strongest supporting evidence in the candidate's own record,
// how strong it is, what proof is missing, and what to do about it. Facts come only from profile items that count
// (resume, confirmed, GitHub); AI-inferred items are never evidence. Strength is rule-based, so it is reproducible.

export type Strength = 'STRONG' | 'MODERATE' | 'WEAK' | 'NONE';
export interface EvidenceItem { where: 'experience' | 'project' | 'achievement' | 'certification' | 'skills'; label: string; text: string; source: Source; quantified: boolean }
export interface EvidenceRow {
  requirement: string;
  kind: 'REQUIRED_SKILL' | 'PREFERRED_SKILL' | 'MANDATORY_RULE' | 'CAPABILITY';
  evidence: EvidenceItem[];     // strongest first, at most 3
  strength: Strength;
  missingProof: string | null;
  action: string;
  origin: 'RULE' | 'AI_VERIFIED';
}

const hasNumber = (t: string) => /\d/.test(t);

/** Every sentence-sized piece of the profile that can serve as evidence, with where it lives. */
export function evidenceItems(p: CandidateProfile): EvidenceItem[] {
  const out: EvidenceItem[] = [];
  for (const e of p.experience.filter(counts)) for (const b of e.bullets) out.push({ where: 'experience', label: `${e.title}${e.company ? ` at ${e.company}` : ''}`, text: b, source: e.source, quantified: hasNumber(b) });
  for (const pr of p.projects.filter(counts)) out.push({ where: 'project', label: pr.name, text: `${pr.description} ${pr.skills.join(' ')}`.trim(), source: pr.source, quantified: hasNumber(pr.description) });
  for (const a of p.achievements.filter(counts)) out.push({ where: 'achievement', label: 'Achievement', text: a.text, source: a.source, quantified: hasNumber(a.text) });
  for (const c of p.certifications.filter(counts)) out.push({ where: 'certification', label: 'Certification', text: c.text, source: c.source, quantified: false });
  return out;
}

const POINTS: Record<EvidenceItem['where'], number> = { experience: 3, project: 2, achievement: 2, certification: 1, skills: 1 };
const points = (i: EvidenceItem) => POINTS[i.where] + (i.quantified ? 1 : 0) + (i.where === 'project' && i.source === 'GITHUB' ? 1 : 0);

/** Every place the profile shows a skill, strongest first. The skills list is included as the weakest kind of evidence. */
export function skillEvidence(p: CandidateProfile, skill: string): EvidenceItem[] {
  const items = evidenceItems(p).filter((i) => i.where === 'project' ? hasSkill(i.text, skill) || p.projects.some((pr) => pr.name === i.label && pr.skills.some((s) => sameSkill(s, skill))) : hasSkill(i.text, skill));
  const listed = p.skills.filter(counts).find((s) => sameSkill(s.name, skill));
  if (listed) items.push({ where: 'skills', label: 'Skills list', text: listed.evidence ?? listed.name, source: listed.source, quantified: false });
  return items.sort((a, b) => points(b) - points(a));
}

function skillRow(p: CandidateProfile, skill: string, kind: EvidenceRow['kind']): EvidenceRow {
  const items = skillEvidence(p, skill);
  const best = items[0] ? points(items[0]) : 0;
  const strength: Strength = !items.length ? 'NONE' : best >= 3 && items.filter((i) => i.where !== 'skills').length >= 2 ? 'STRONG' : best >= 2 ? 'MODERATE' : 'WEAK';
  const top = items[0];
  let missingProof: string | null = null, action: string;
  if (strength === 'NONE') { missingProof = `Nothing in your resume, projects or GitHub shows ${skill}.`; action = `Do not claim ${skill}. Build or document a small piece of work that uses it, or leave it as a stated learning goal.`; }
  else if (strength === 'WEAK') { missingProof = `${skill} is only listed; no project or role shows it in use.`; action = `Add a project or bullet that shows ${skill} in use, with what it achieved.`; }
  else if (strength === 'MODERATE') { missingProof = items.some((i) => i.quantified) ? 'Evidence comes from a single place.' : 'No measurable outcome is attached to this evidence.'; action = `Lead with ${top!.label}${items.some((i) => i.quantified) ? '' : '; add a measurable result if you have one'}.`; }
  else action = `Highlight ${top!.label}; it is backed by more than one item.`;
  return { requirement: skill, kind, evidence: items.slice(0, 3), strength, missingProof, action, origin: 'RULE' };
}

export interface AiCapability { requirement: string; quote: string | null }
const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Rows for capabilities an LLM pulled from the posting. The quote must exist verbatim in the candidate's record, or the row is NONE. */
export function verifiedCapabilityRows(p: CandidateProfile, caps: AiCapability[]): EvidenceRow[] {
  const items = evidenceItems(p);
  return caps.slice(0, 12).map((c): EvidenceRow => {
    const q = c.quote ? flat(c.quote) : '';
    const hit = q.length >= 12 ? items.find((i) => flat(i.text).includes(q)) : undefined;
    if (!hit) return { requirement: c.requirement, kind: 'CAPABILITY', evidence: [], strength: 'NONE', missingProof: 'No statement in your profile supports this (an unverifiable quote was discarded).', action: 'Do not claim this unless you can show it; add real evidence first.', origin: 'AI_VERIFIED' };
    const strength: Strength = hit.quantified && hit.where !== 'certification' ? 'STRONG' : 'MODERATE';
    return { requirement: c.requirement, kind: 'CAPABILITY', evidence: [hit], strength, missingProof: hit.quantified ? null : 'No measurable outcome is stated.', action: `Highlight ${hit.label}${hit.quantified ? '' : '; add a measurable result if you have one'}.`, origin: 'AI_VERIFIED' };
  });
}

export function mapEvidence(p: CandidateProfile, job: JobFacts, capabilities: AiCapability[] = []): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  const seen = new Set<string>();
  for (const r of job.requiredSkills) if (!seen.has(canon(r))) { seen.add(canon(r)); rows.push(skillRow(p, r, 'REQUIRED_SKILL')); }
  for (const r of job.preferredSkills) if (!seen.has(canon(r))) { seen.add(canon(r)); rows.push(skillRow(p, r, 'PREFERRED_SKILL')); }
  for (const k of checkEligibility(p, job).checks.filter((c) => c.kind === 'MANDATORY' && c.result !== 'NOT_STATED')) {
    const strength: Strength = k.result === 'PASS' ? 'STRONG' : k.result === 'PARTIAL' ? 'MODERATE' : k.result === 'UNKNOWN' ? 'WEAK' : 'NONE';
    rows.push({ requirement: k.rule, kind: 'MANDATORY_RULE', evidence: [], strength, missingProof: k.result === 'PASS' ? null : k.detail,
      action: k.result === 'PASS' ? 'Met.' : k.result === 'UNKNOWN' ? 'Complete the missing profile field so this can be checked.' : k.result === 'PARTIAL' ? 'Close to the stated minimum; confirm on the original posting.' : 'Not met; confirm on the original posting before spending time.', origin: 'RULE' });
    rows[rows.length - 1]!.evidence = [{ where: 'skills', label: k.rule, text: k.detail, source: 'RESUME', quantified: false }];
  }
  return [...rows, ...verifiedCapabilityRows(p, capabilities)];
}

// ── Application strategy ─────────────────────────────────────

export interface Strategy {
  highlightProjects: { name: string; why: string; origin: 'EXISTING' }[];
  priorityAchievements: { text: string; why: string; origin: 'EXISTING' }[];
  bulletsToTailor: { bullet: string; from: string; reason: string; origin: 'EXISTING' }[];
  missingSkills: { skill: string; required: boolean }[];
  interviewTopics: { topic: string; reason: string }[];
  portfolio: { improvementNeeded: boolean; suggestion: string | null; origin: 'SUGGESTED' };
  notes: string[];
}

export function buildStrategy(p: CandidateProfile, job: JobFacts, rows: EvidenceRow[]): Strategy {
  const skillRows = rows.filter((r) => r.kind === 'REQUIRED_SKILL' || r.kind === 'PREFERRED_SKILL');
  const wanted = skillRows.map((r) => r.requirement);

  const projects = p.projects.filter(counts).map((pr) => {
    const hits = skillRows.filter((r) => r.strength !== 'NONE' && r.evidence.some((e) => e.where === 'project' && e.label === pr.name));
    return { pr, hits, pts: hits.reduce((s, r) => s + (r.kind === 'REQUIRED_SKILL' ? 2 : 1), 0) };
  }).filter((x) => x.pts > 0).sort((a, b) => b.pts - a.pts).slice(0, 2);

  const jobWords = wanted.concat(job.title.split(/\s+/).filter((w) => w.length > 3));
  const relevant = (t: string) => jobWords.filter((w) => hasSkill(t, w));
  const achievements = [...p.achievements.filter(counts).map((a) => a.text), ...p.experience.filter(counts).flatMap((e) => e.bullets.filter(hasNumber))]
    .map((t) => ({ t, w: relevant(t) })).filter((x) => x.w.length || hasNumber(x.t)).sort((a, b) => b.w.length - a.w.length || Number(hasNumber(b.t)) - Number(hasNumber(a.t))).slice(0, 3);

  const bullets = p.experience.filter(counts).flatMap((e) => e.bullets.map((b) => ({ b, from: `${e.title}${e.company ? ` at ${e.company}` : ''}`, w: relevant(b) })))
    .filter((x) => x.w.length).sort((a, b) => b.w.length - a.w.length).slice(0, 4);

  const missing = skillRows.filter((r) => r.strength === 'NONE').map((r) => ({ skill: r.requirement, required: r.kind === 'REQUIRED_SKILL' }))
    .sort((a, b) => Number(b.required) - Number(a.required));

  const topics: Strategy['interviewTopics'] = [];
  for (const r of skillRows.filter((x) => x.strength === 'STRONG' || x.strength === 'MODERATE').slice(0, 4)) topics.push({ topic: r.requirement, reason: `Expect questions on it; be ready to walk through ${r.evidence[0]!.label}.` });
  for (const m of missing.filter((x) => x.required).slice(0, 3)) topics.push({ topic: m.skill, reason: 'Listed as required and not in your record; be honest about your level and say how you would learn it.' });

  const weak = skillRows.filter((r) => r.kind === 'REQUIRED_SKILL' && (r.strength === 'NONE' || r.strength === 'WEAK'));
  const needed = !p.projects.filter(counts).length || weak.length >= 2;
  const notes: string[] = [];
  if (!p.projects.filter(counts).length) notes.push('No projects in your profile: there is nothing to highlight yet.');
  if (!skillRows.length) notes.push('The posting lists no skills we could read, so the strategy is limited. Read the original posting.');
  return {
    highlightProjects: projects.map(({ pr, hits }) => ({ name: pr.name, why: `Evidence for ${hits.map((h) => h.requirement).join(', ')}.`, origin: 'EXISTING' as const })),
    priorityAchievements: achievements.map((a) => ({ text: a.t, why: a.w.length ? `Mentions ${a.w.slice(0, 3).join(', ')}.` : 'Quantified result.', origin: 'EXISTING' as const })),
    bulletsToTailor: bullets.map((x) => ({ bullet: x.b, from: x.from, reason: `Already mentions ${x.w.slice(0, 3).join(', ')}; put the posting's wording first without adding anything new.`, origin: 'EXISTING' as const })),
    missingSkills: missing, interviewTopics: topics,
    portfolio: { improvementNeeded: needed, origin: 'SUGGESTED', suggestion: needed ? `A future improvement, not a current claim: build one small project that uses ${weak.slice(0, 2).map((r) => r.requirement).join(' and ') || 'the skills this role asks for'}, then add it to your profile once it exists.` : null },
    notes,
  };
}
