import { counts, degreeLevel, totalExperienceYears, type CandidateProfile } from './candidate.js';

export interface JobFacts {
  id?: string; title: string; company: string; description: string | null; location: string | null;
  workMode: string | null; employmentType: string | null; roleFamily: string | null; seniority: string | null;
  experienceMinYears: number | null; graduationYears: number[]; degreeRequirement: string | null;
  requiredSkills: string[]; preferredSkills: string[];
}

export type CheckResult = 'PASS' | 'FAIL' | 'PARTIAL' | 'UNKNOWN' | 'NOT_STATED';
export interface Check { rule: string; kind: 'MANDATORY' | 'PREFERENCE'; result: CheckResult; detail: string }
export type EligibilityStatus = 'ELIGIBLE' | 'POTENTIALLY_ELIGIBLE' | 'INELIGIBLE' | 'INSUFFICIENT_INFORMATION';
export interface Eligibility { status: EligibilityStatus; checks: Check[]; blockers: string[]; unknowns: string[] }

const LEVEL_NAME = ["Diploma", "Bachelor's", "Master's", 'PhD'];
const reqLevel = (d: string | null) => (d == null ? null : /ph/i.test(d) ? 3 : /master/i.test(d) ? 2 : /bachelor/i.test(d) ? 1 : null);

/** Country the posting says the candidate must be authorized to work in; null when it says nothing. Text is untrusted data; only matched with fixed patterns. */
export function requiredWorkAuthorization(text: string): string | null {
  const m = /(?:[Mm]ust|[Nn]eed to|[Rr]equired to|[Ss]hould)\s+(?:be\s+)?(?:legally\s+)?(?:[Aa]uthori[sz]ed|[Ee]ligible|[Ee]ntitled)\s+to\s+work\s+(?:in|within)\s+(?:the\s+)?([A-Z][A-Za-z.]*(?:\s+[A-Z][A-Za-z.]*){0,2})/.exec(text);
  return m ? m[1]!.replace(/\.$/, '') : null;
}
export const noSponsorship = (text: string) => /(?:no|not\s+(?:able|offer|provid)\w*(?:\s+\w+){0,3})\s+(?:visa\s+)?sponsorship|unable to (?:provide|offer) (?:visa )?sponsorship|sponsorship (?:is )?not (?:available|provided|offered)|will not sponsor/i.test(text);

const COUNTRY_ALIAS: Record<string, string> = { us: 'united states', usa: 'united states', 'u.s.': 'united states', 'u.s.a.': 'united states', uk: 'united kingdom', 'u.k.': 'united kingdom' };
const country = (s: string) => { const k = s.trim().toLowerCase(); return COUNTRY_ALIAS[k] ?? k; };

export function checkEligibility(p: CandidateProfile, job: JobFacts): Eligibility {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const text = `${job.title}\n${job.description ?? ''}`;

  // 1. Graduation year (mandatory only when the posting names years)
  // Conflicting sources: facts the candidate confirmed win over facts extracted from a resume.
  const eduAll = p.education.filter(counts);
  const edu = eduAll.some((e) => e.source === 'CONFIRMED') ? eduAll.filter((e) => e.source === 'CONFIRMED') : eduAll;
  const gradYear = edu.map((e) => e.graduationYear).filter((y): y is number => y != null).sort((a, b) => b - a)[0] ?? null;
  if (!job.graduationYears.length) add({ rule: 'Graduation year', kind: 'MANDATORY', result: 'NOT_STATED', detail: 'The posting does not name graduation years.' });
  else if (gradYear == null) add({ rule: 'Graduation year', kind: 'MANDATORY', result: 'UNKNOWN', detail: `Posting names ${job.graduationYears.join(', ')}; your graduation year is not in your profile.` });
  else if (job.graduationYears.includes(gradYear)) add({ rule: 'Graduation year', kind: 'MANDATORY', result: 'PASS', detail: `You graduate in ${gradYear}; the posting names ${job.graduationYears.join(', ')}.` });
  else add({ rule: 'Graduation year', kind: 'MANDATORY', result: 'FAIL', detail: `Posting names ${job.graduationYears.join(', ')}; you graduate in ${gradYear}.` });

  // 2. Experience. Short by more than a year fails; short by up to a year is only partial because postings are soft.
  const years = totalExperienceYears(p, job.employmentType === 'INTERNSHIP');
  if (job.experienceMinYears == null || job.experienceMinYears <= 0) add({ rule: 'Experience', kind: 'MANDATORY', result: 'NOT_STATED', detail: 'No minimum experience stated.' });
  else if (years == null) add({ rule: 'Experience', kind: 'MANDATORY', result: 'UNKNOWN', detail: `Posting asks for ${job.experienceMinYears}+ years; your profile has no dated experience.` });
  else if (years >= job.experienceMinYears) add({ rule: 'Experience', kind: 'MANDATORY', result: 'PASS', detail: `${years} years on your profile vs ${job.experienceMinYears}+ asked.` });
  else if (job.experienceMinYears - years <= 1) add({ rule: 'Experience', kind: 'MANDATORY', result: 'PARTIAL', detail: `${years} years on your profile, ${job.experienceMinYears}+ asked (within a year).` });
  else add({ rule: 'Experience', kind: 'MANDATORY', result: 'FAIL', detail: `${years} years on your profile, ${job.experienceMinYears}+ asked.` });

  // 3. Degree
  const need = reqLevel(job.degreeRequirement);
  const have = edu.map((e) => degreeLevel(e.degree)).filter((l): l is 0 | 1 | 2 | 3 => l != null).sort((a, b) => b - a)[0];
  if (need == null) add({ rule: 'Degree', kind: 'MANDATORY', result: 'NOT_STATED', detail: 'No degree requirement stated.' });
  else if (have == null) add({ rule: 'Degree', kind: 'MANDATORY', result: 'UNKNOWN', detail: `Posting wants ${job.degreeRequirement}; no degree level in your profile.` });
  else if (have >= need) add({ rule: 'Degree', kind: 'MANDATORY', result: 'PASS', detail: `${LEVEL_NAME[have]} meets ${job.degreeRequirement}.` });
  else add({ rule: 'Degree', kind: 'MANDATORY', result: 'FAIL', detail: `Posting wants ${job.degreeRequirement}; your highest listed degree is ${LEVEL_NAME[have]}.` });

  // 4. Work authorization / sponsorship, from fixed patterns in the posting text
  const authCountry = requiredWorkAuthorization(text);
  const auth = p.preferences.workAuthorization.map(country);
  if (authCountry) {
    if (!auth.length) add({ rule: 'Work authorization', kind: 'MANDATORY', result: 'UNKNOWN', detail: `Posting requires authorization to work in ${authCountry}; none set in your profile.` });
    else if (auth.includes(country(authCountry))) add({ rule: 'Work authorization', kind: 'MANDATORY', result: 'PASS', detail: `You are authorized to work in ${authCountry}.` });
    else add({ rule: 'Work authorization', kind: 'MANDATORY', result: 'FAIL', detail: `Posting requires authorization to work in ${authCountry}; your profile lists ${p.preferences.workAuthorization.join(', ')}.` });
  } else if (noSponsorship(text)) {
    const n = p.preferences.needsSponsorship;
    add({ rule: 'Visa sponsorship', kind: 'MANDATORY', result: n == null ? 'UNKNOWN' : n ? 'FAIL' : 'PASS', detail: n == null ? 'Posting offers no sponsorship; your profile does not say whether you need it.' : n ? 'Posting offers no visa sponsorship and you need it.' : 'Posting offers no sponsorship; you do not need it.' });
  } else add({ rule: 'Work authorization', kind: 'MANDATORY', result: 'NOT_STATED', detail: 'No work-authorization requirement detected.' });

  // 5. Location. A posting always has a location, so it only becomes a mandatory requirement when the candidate said they will not relocate.
  const locs = p.preferences.locations.map((l) => l.toLowerCase());
  const jobLoc = (job.location ?? '').toLowerCase();
  const strict = p.preferences.willingToRelocate === false && locs.length > 0;
  const loc = (result: CheckResult, detail: string) => add({ rule: 'Location', kind: strict ? 'MANDATORY' : 'PREFERENCE', result, detail });
  if (job.workMode === 'REMOTE') loc('PASS', 'Posting is remote.');
  else if (!jobLoc) add({ rule: 'Location', kind: 'MANDATORY', result: 'NOT_STATED', detail: 'Posting gives no location.' });
  else if (locs.some((l) => jobLoc.includes(l) || l.includes(jobLoc))) loc('PASS', `${job.location} matches your preferred locations.`);
  else if (p.preferences.willingToRelocate === true) loc('PASS', `You are willing to relocate to ${job.location}.`);
  else if (strict) loc('FAIL', `Posting is in ${job.location}; you will not relocate from ${p.preferences.locations.join(', ')}.`);
  else loc('UNKNOWN', `Posting is in ${job.location}; your location or relocation preference is not set.`);

  // Preferences: shown, but never decide eligibility
  const et = p.preferences.employmentTypes;
  if (et.length && job.employmentType && !et.includes(job.employmentType as never)) add({ rule: 'Employment type', kind: 'PREFERENCE', result: 'FAIL', detail: `You prefer ${et.join('/')}; this is ${job.employmentType}.` });
  const wm = p.preferences.workModes;
  if (wm.length && job.workMode && !wm.includes(job.workMode as never)) add({ rule: 'Work arrangement', kind: 'PREFERENCE', result: 'FAIL', detail: `You prefer ${wm.join('/')}; this is ${job.workMode}.` });
  if (p.preferences.excludedCompanies.some((c) => c.toLowerCase() === job.company.toLowerCase())) add({ rule: 'Excluded company', kind: 'PREFERENCE', result: 'FAIL', detail: `${job.company} is on your exclusion list.` });

  const mand = checks.filter((c) => c.kind === 'MANDATORY');
  const blockers = mand.filter((c) => c.result === 'FAIL').map((c) => `${c.rule}: ${c.detail}`);
  const unknowns = mand.filter((c) => c.result === 'UNKNOWN').map((c) => `${c.rule}: ${c.detail}`);
  const stated = mand.filter((c) => c.result !== 'NOT_STATED');
  let status: EligibilityStatus;
  if (blockers.length) status = 'INELIGIBLE';
  else if (stated.length && stated.every((c) => c.result === 'UNKNOWN')) status = 'INSUFFICIENT_INFORMATION';
  else if (unknowns.length || mand.some((c) => c.result === 'PARTIAL')) status = 'POTENTIALLY_ELIGIBLE';
  else status = 'ELIGIBLE';
  return { status, checks, blockers, unknowns };
}

type JobRow = { id: string; title: string; company: string; description: string | null; location: string; workMode: string | null; employmentType: string | null; roleFamily: string | null; seniority: string | null; experienceMinYears: number | null; graduationYears: number[]; degreeRequirement: string | null; requiredSkills: string[]; preferredSkills: string[] };
export const jobToFacts = (j: JobRow): JobFacts => ({
  id: j.id, title: j.title, company: j.company, description: j.description, location: j.location, workMode: j.workMode, employmentType: j.employmentType,
  roleFamily: j.roleFamily, seniority: j.seniority, experienceMinYears: j.experienceMinYears, graduationYears: j.graduationYears, degreeRequirement: j.degreeRequirement,
  requiredSkills: j.requiredSkills, preferredSkills: j.preferredSkills,
});
