import { counts, hasSkill, type CandidateProfile } from './candidate.js';
import { checkEligibility, type Eligibility, type JobFacts } from './eligibility.js';
import { canon, sameSkill } from './skills.js';

export interface MatchWeights { required: number; preferred: number; experience: number; projects: number; education: number; preferences: number }
export const DEFAULT_WEIGHTS: MatchWeights = { required: 40, preferred: 10, experience: 15, projects: 15, education: 5, preferences: 15 };

export interface Component { key: keyof MatchWeights; label: string; score: number | null; weight: number; detail: string }
export interface Matched { requirement: string; evidence: string; where: 'skills' | 'experience' | 'project' }
export interface MatchResult {
  basis: 'estimate'; // HireMap estimate, not an employer ATS score or interview probability
  eligibility: Eligibility;
  score: number | null; // null when the posting states too little to score
  components: Component[];
  matched: Matched[]; missing: string[]; uncertain: string[];
  recommendation: 'APPLY' | 'CONSIDER' | 'STRETCH' | 'SKIP' | 'REVIEW_INFO';
  headline: string; nextActions: string[];
}

const ROLE_WORDS: Record<string, string[]> = {
  'Software Engineering': ['software', 'developer', 'engineer', 'backend', 'frontend', 'full stack', 'sde'],
  'Data': ['data', 'analyst', 'analytics', 'bi', 'business intelligence'], 'Machine Learning': ['machine learning', 'ml', 'ai', 'research'],
  'Product': ['product'], 'Design': ['design', 'ux'], 'DevOps': ['devops', 'sre', 'platform', 'infrastructure', 'cloud'],
};

export function evaluateMatch(p: CandidateProfile, job: JobFacts, weights: MatchWeights = DEFAULT_WEIGHTS): MatchResult {
  const eligibility = checkEligibility(p, job);
  const skills = p.skills.filter(counts);
  const matched: Matched[] = [];
  const evidenceFor = (req: string): Matched | null => {
    const sk = skills.find((s) => sameSkill(s.name, req));
    if (sk) return { requirement: req, evidence: sk.evidence ?? `Listed in skills (${sk.source.toLowerCase()})`, where: 'skills' };
    for (const e of p.experience.filter(counts)) { const b = e.bullets.find((x) => hasSkill(x, req)); if (b) return { requirement: req, evidence: `${e.title}: ${b}`, where: 'experience' }; }
    for (const pr of p.projects.filter(counts)) { if (pr.skills.some((s) => sameSkill(s, req)) || hasSkill(`${pr.name} ${pr.description}`, req)) return { requirement: req, evidence: `Project ${pr.name}: ${pr.description.slice(0, 160)}`, where: 'project' }; }
    return null;
  };

  const reqs = [...new Set(job.requiredSkills.map(canon))].map((c) => job.requiredSkills.find((r) => canon(r) === c)!);
  const prefs = [...new Set(job.preferredSkills.map(canon))].map((c) => job.preferredSkills.find((r) => canon(r) === c)!).filter((s) => !reqs.some((r) => sameSkill(r, s)));
  const reqHit = reqs.map((r) => ({ r, m: evidenceFor(r) }));
  const prefHit = prefs.map((r) => ({ r, m: evidenceFor(r) }));
  for (const h of [...reqHit, ...prefHit]) if (h.m) matched.push(h.m);
  const missing = reqHit.filter((h) => !h.m).map((h) => h.r);

  const comps: Component[] = [];
  const cov = (hits: { m: Matched | null }[]) => hits.filter((h) => h.m).length / hits.length;
  comps.push({ key: 'required', label: 'Required skills', weight: weights.required, score: reqs.length ? cov(reqHit) : null, detail: reqs.length ? `${reqHit.filter((h) => h.m).length} of ${reqs.length} required skills evidenced` : 'The posting lists no required skills we could read.' });
  comps.push({ key: 'preferred', label: 'Preferred skills', weight: weights.preferred, score: prefs.length ? cov(prefHit) : null, detail: prefs.length ? `${prefHit.filter((h) => h.m).length} of ${prefs.length} preferred skills evidenced` : 'No preferred skills listed.' });

  const inExp = reqHit.filter((h) => h.m?.where === 'experience').length;
  const titleHit = p.experience.filter(counts).some((e) => ROLE_WORDS[job.roleFamily ?? '']?.some((w) => e.title.toLowerCase().includes(w)));
  const hasExp = p.experience.filter(counts).length > 0;
  comps.push({ key: 'experience', label: 'Relevant experience', weight: weights.experience, score: !hasExp ? null : Math.min(1, (reqs.length ? inExp / reqs.length : 0) + (titleHit ? 0.4 : 0)), detail: !hasExp ? 'No experience or internships in your profile.' : `${inExp} required skills evidenced in experience${titleHit ? '; a past title fits this role family' : ''}` });

  const inProj = reqHit.filter((h) => h.m?.where === 'project').length;
  const hasProj = p.projects.filter(counts).length > 0;
  comps.push({ key: 'projects', label: 'Project evidence', weight: weights.projects, score: !hasProj ? null : reqs.length ? Math.min(1, inProj / Math.max(1, Math.ceil(reqs.length / 2))) : null, detail: !hasProj ? 'No projects in your profile.' : `${inProj} required skills evidenced in projects` });

  const ed = eligibility.checks.find((c) => c.rule === 'Degree');
  comps.push({ key: 'education', label: 'Education', weight: weights.education, score: ed?.result === 'PASS' ? 1 : ed?.result === 'FAIL' ? 0 : null, detail: ed?.detail ?? '' });

  const pr = p.preferences; const hit: string[] = []; const miss: string[] = []; let n = 0;
  const check = (known: boolean, ok: boolean, label: string) => { if (!known) return; n++; (ok ? hit : miss).push(label); };
  const jt = job.title.toLowerCase();
  check(pr.targetRoles.length > 0, pr.targetRoles.some((r) => jt.includes(r.toLowerCase()) || r.toLowerCase().includes(jt)) || pr.targetRoles.some((r) => (job.roleFamily ?? '').toLowerCase() && r.toLowerCase().includes((job.roleFamily ?? '').toLowerCase().split(' ')[0]!)), 'target role');
  check(pr.employmentTypes.length > 0 && !!job.employmentType, pr.employmentTypes.includes(job.employmentType as never), 'employment type');
  check(pr.workModes.length > 0 && !!job.workMode, pr.workModes.includes(job.workMode as never), 'work arrangement');
  check(pr.locations.length > 0 && !!job.location, job.workMode === 'REMOTE' || pr.locations.some((l) => (job.location ?? '').toLowerCase().includes(l.toLowerCase())), 'location');
  comps.push({ key: 'preferences', label: 'Your preferences', weight: weights.preferences, score: n ? hit.length / n : null, detail: n ? `Fits: ${hit.join(', ') || 'none'}${miss.length ? `; does not fit: ${miss.join(', ')}` : ''}` : 'No preferences set.' });

  // Unknown components are dropped and the remaining weights renormalised. No skills data at all means no score.
  const live = comps.filter((c) => c.score != null);
  const hasSkillSignal = comps.find((c) => c.key === 'required')!.score != null || comps.find((c) => c.key === 'preferred')!.score != null;
  const wsum = live.reduce((s, c) => s + c.weight, 0);
  const score = hasSkillSignal && wsum > 0 ? Math.round((live.reduce((s, c) => s + (c.score as number) * c.weight, 0) / wsum) * 100) : null;

  const uncertain = [...eligibility.unknowns, ...(reqs.length === 0 ? ['The posting lists no required skills we could read; open the original posting to check.'] : [])];
  const nextActions: string[] = [];
  let recommendation: MatchResult['recommendation'], headline: string;
  if (eligibility.status === 'INELIGIBLE') { recommendation = 'SKIP'; headline = `Not eligible: ${eligibility.blockers[0]}`; nextActions.push('Skip this role unless the posting is flexible on this requirement; confirm on the original posting.'); }
  else if (eligibility.status === 'INSUFFICIENT_INFORMATION') { recommendation = 'REVIEW_INFO'; headline = 'Cannot judge eligibility from your current profile.'; nextActions.push('Complete the missing profile fields listed under "Uncertain".'); }
  else if (score == null) { recommendation = 'REVIEW_INFO'; headline = 'Eligibility looks fine, but the posting lists too little to score.'; nextActions.push('Read the original posting.'); }
  else {
    recommendation = score >= 70 ? 'APPLY' : score >= 45 ? 'CONSIDER' : 'STRETCH';
    headline = recommendation === 'APPLY' ? 'Strong evidence for the stated requirements.' : recommendation === 'CONSIDER' ? 'Partial evidence; some gaps.' : 'Large gaps against the stated requirements.';
    if (eligibility.status === 'POTENTIALLY_ELIGIBLE') headline += ' Eligibility still has open questions.';
  }
  if (missing.length) nextActions.push(`Gaps to close or evidence: ${missing.slice(0, 5).join(', ')}.`);
  if (matched.length && !p.projects.length) nextActions.push('Add projects so skills are backed by evidence.');
  return { basis: 'estimate', eligibility, score, components: comps, matched, missing, uncertain, recommendation, headline, nextActions };
}

/** Rank: eligible first, then potentially eligible, then insufficient; ineligible never outranks them. */
const TIER: Record<string, number> = { ELIGIBLE: 0, POTENTIALLY_ELIGIBLE: 1, INSUFFICIENT_INFORMATION: 2, INELIGIBLE: 3 };
export const rankKey = (m: MatchResult) => TIER[m.eligibility.status]! * 1000 - (m.score ?? -1);

// ── Transferable capabilities across career tracks ───────────
export const TRACKS: Record<string, string[]> = {
  'Data Analyst': ['sql', 'python', 'excel', 'tableau', 'power bi', 'statistics', 'pandas', 'numpy', 'looker'],
  'Product Analyst': ['sql', 'a/b testing', 'statistics', 'python', 'excel', 'tableau', 'looker'],
  'Business Intelligence Analyst': ['sql', 'tableau', 'power bi', 'excel', 'looker', 'snowflake', 'bigquery'],
  'AI Product Engineer': ['python', 'llm', 'generative ai', 'machine learning', 'nlp', 'react', 'typescript', 'rest'],
  'Full-stack Engineer': ['javascript', 'typescript', 'react', 'node.js', 'postgresql', 'rest', 'docker', 'git'],
  'Machine Learning Engineer': ['python', 'machine learning', 'deep learning', 'pytorch', 'tensorflow', 'scikit-learn', 'pandas', 'numpy'],
};
export function transferable(p: CandidateProfile): { track: string; evidence: { item: string; skills: string[] }[] }[] {
  const items = [...p.projects.filter(counts).map((x) => ({ item: `Project: ${x.name}`, skills: x.skills.length ? x.skills : [] })), ...p.experience.filter(counts).map((x) => ({ item: `${x.title}${x.company ? ` @ ${x.company}` : ''}`, skills: Object.values(TRACKS).flat().filter((s, i, a) => a.indexOf(s) === i && x.bullets.some((b) => hasSkill(b, s))) }))];
  return Object.entries(TRACKS).map(([track, ts]) => ({
    track, evidence: items.map((i) => ({ item: i.item, skills: i.skills.filter((s) => ts.some((t) => sameSkill(t, s))) })).filter((e) => e.skills.length >= 2),
  })).filter((t) => t.evidence.length);
}
