import { counts, type CandidateProfile } from './candidate.js';
import type { JobFacts } from './eligibility.js';
import { skillEvidence } from './evidenceMap.js';
import { evaluateMatch, type MatchResult } from './match.js';
import { canon } from './skills.js';

// Opportunity-fit score out of 100 with the weights the product defined:
// skills 30, project experience 25, professional experience 20, eligibility 15, role preferences 10.
// Mandatory eligibility failures are NOT hidden inside the number: they are reported as `blocked` with their reasons.
// This is HireMap's estimate from the posting text and the profile, not an employer ATS score or a shortlisting probability.

export const FIT_WEIGHTS = { skills: 30, projects: 25, experience: 20, eligibility: 15, preferences: 10 } as const;
// shortcut: thresholds are product judgement, not fitted to outcome data. Revisit once enough application outcomes exist.
export const FIT_THRESHOLDS = { strong: 75, worth: 55, stretch: 35 } as const;
export type FitCategory = 'STRONG_FIT' | 'WORTH_APPLYING' | 'STRETCH' | 'LOW_FIT';
export const CATEGORY_LABEL: Record<FitCategory, string> = { STRONG_FIT: 'Strong fit', WORTH_APPLYING: 'Worth applying', STRETCH: 'Stretch opportunity', LOW_FIT: 'Low fit' };

export interface FitComponent { key: keyof typeof FIT_WEIGHTS; label: string; weight: number; score: number | null; detail: string }
export interface FitResult {
  basis: 'estimate';
  disclaimer: string;
  score: number | null;
  category: FitCategory | null;
  blocked: boolean;      // a mandatory eligibility rule fails: do not apply unless the posting is flexible
  blockers: string[];
  components: FitComponent[];
  match: MatchResult;
}

export const DISCLAIMER = "HireMap's estimated compatibility from the posting text and your profile. It is not the employer's ATS score and not a probability of being shortlisted.";

export const categoryOf = (score: number): FitCategory =>
  score >= FIT_THRESHOLDS.strong ? 'STRONG_FIT' : score >= FIT_THRESHOLDS.worth ? 'WORTH_APPLYING' : score >= FIT_THRESHOLDS.stretch ? 'STRETCH' : 'LOW_FIT';

export function fitScore(p: CandidateProfile, job: JobFacts): FitResult {
  const match = evaluateMatch(p, job, { required: 24, preferred: 6, experience: 20, projects: 25, education: 0, preferences: 10 });
  const c = (k: string) => match.components.find((x) => x.key === k)!;
  const req = c('required'), pref = c('preferred');

  // Skills: required carries most of the weight; preferred only counts when the posting lists some.
  const skillsScore = req.score != null && pref.score != null ? (req.score * 0.8 + pref.score * 0.2) : (req.score ?? pref.score);
  const skillsDetail = [req.score != null ? req.detail : null, pref.score != null ? pref.detail : null].filter(Boolean).join('; ') || 'The posting lists no skills we could read.';

  // Eligibility share: passing mandatory checks over the mandatory checks we could actually evaluate.
  const mand = match.eligibility.checks.filter((k) => k.kind === 'MANDATORY' && (k.result === 'PASS' || k.result === 'FAIL' || k.result === 'PARTIAL'));
  const eligScore = mand.length ? mand.reduce((s, k) => s + (k.result === 'PASS' ? 1 : k.result === 'PARTIAL' ? 0.5 : 0), 0) / mand.length : null;
  const eligDetail = mand.length ? `${mand.filter((k) => k.result === 'PASS').length} of ${mand.length} stated mandatory requirements met` : 'No mandatory requirements could be evaluated against your profile.';

  // Project and experience evidence are counted from every place a skill is shown. (The match engine labels a skill by its
  // first hit, so a skill that is both listed and used in a project would not count as project evidence.)
  const reqs = [...new Set(job.requiredSkills.map(canon))].map((k) => job.requiredSkills.find((r) => canon(r) === k)!);
  const where = reqs.map((r) => new Set(skillEvidence(p, r).map((i) => i.where)));
  const hasProjects = p.projects.some(counts), hasExperience = p.experience.some(counts);
  const projHits = where.filter((w) => w.has('project')).length, expHits = where.filter((w) => w.has('experience')).length;
  // Having nothing is zero evidence (not unknown) when the posting asks for it; otherwise an irrelevant project would score below none.
  const projScore = !reqs.length ? null : !hasProjects ? 0 : Math.min(1, projHits / Math.max(1, Math.ceil(reqs.length / 2)));
  const expScore = hasExperience ? (reqs.length ? Math.min(1, expHits / reqs.length) : null) : (job.experienceMinYears ?? 0) > 0 ? 0 : null;
  const projDetail = !reqs.length ? 'The posting lists no required skills to look for in projects.' : !hasProjects ? 'No projects in your profile.' : `${projHits} of ${reqs.length} required skills shown in your projects`;
  const expDetail = hasExperience ? (reqs.length ? `${expHits} of ${reqs.length} required skills shown in your work or internships` : 'The posting lists no required skills to look for in experience.') : (job.experienceMinYears ?? 0) > 0 ? `The posting asks for ${job.experienceMinYears}+ years and your profile has no experience.` : 'No experience asked for or listed.';

  const components: FitComponent[] = [
    { key: 'skills', label: 'Skills alignment', weight: FIT_WEIGHTS.skills, score: skillsScore, detail: skillsDetail },
    { key: 'projects', label: 'Relevant project experience', weight: FIT_WEIGHTS.projects, score: projScore, detail: projDetail },
    { key: 'experience', label: 'Professional experience', weight: FIT_WEIGHTS.experience, score: expScore, detail: expDetail },
    { key: 'eligibility', label: 'Eligibility', weight: FIT_WEIGHTS.eligibility, score: eligScore, detail: eligDetail },
    { key: 'preferences', label: 'Role preferences', weight: FIT_WEIGHTS.preferences, score: c('preferences').score, detail: c('preferences').detail },
  ];

  // Same convention as the match engine: components that cannot be judged are dropped and the rest renormalised;
  // with no skills information at all there is no score.
  const live = components.filter((k) => k.score != null);
  const wsum = live.reduce((s, k) => s + k.weight, 0);
  const score = skillsScore != null && wsum > 0 ? Math.round((live.reduce((s, k) => s + (k.score as number) * k.weight, 0) / wsum) * 100) : null;
  return {
    basis: 'estimate', disclaimer: DISCLAIMER, score, category: score == null ? null : categoryOf(score),
    blocked: match.eligibility.status === 'INELIGIBLE', blockers: match.eligibility.blockers, components, match,
  };
}
