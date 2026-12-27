import { z } from 'zod';
import { SKILL_VOCAB } from '../ingestion/normalize.js';
import { canon } from './skills.js';

// Provenance: every fact says where it came from. GITHUB = read from a public repository README/manifest. Only RESUME/CONFIRMED/GITHUB facts count toward eligibility and match scores.
export const Source = z.enum(['CONFIRMED', 'RESUME', 'GITHUB', 'INFERRED']);
export type Source = z.infer<typeof Source>;
export const EvidenceRef = z.object({ type: z.enum(['url', 'document', 'note']), value: z.string().trim().min(1).max(300) });
export type EvidenceRef = z.infer<typeof EvidenceRef>;
const prov = { source: Source, evidence: z.string().max(600).nullable().default(null), evidenceRefs: z.array(EvidenceRef).max(5).optional() };
const short = (n = 200) => z.string().trim().max(n);

export const EducationItem = z.object({
  institution: short().nullable().default(null), degree: short(120).nullable().default(null), field: short(120).nullable().default(null),
  graduationYear: z.number().int().min(1990).max(2040).nullable().default(null), cgpa: z.number().min(0).max(10).nullable().default(null), ...prov,
});
export const ExperienceItem = z.object({
  title: short(), company: short().nullable().default(null), kind: z.enum(['INTERNSHIP', 'JOB', 'OTHER']).default('OTHER'),
  start: short(40).nullable().default(null), end: short(40).nullable().default(null), months: z.number().int().min(0).max(600).nullable().default(null),
  bullets: z.array(short(500)).max(20).default([]), ...prov,
});
export const ProjectItem = z.object({
  name: short(), description: short(1500).default(''), skills: z.array(short(60)).max(30).default([]), link: short(300).nullable().default(null), ...prov,
});
export const SkillItem = z.object({ name: short(60).min(1), ...prov });
export const TextItem = z.object({ text: short(400).min(1), ...prov });

export const Preferences = z.object({
  targetRoles: z.array(short(80)).max(10).default([]),
  tracks: z.array(z.object({ name: short(60), roles: z.array(short(80)).max(10).default([]) })).max(6).default([]),
  locations: z.array(short(80)).max(10).default([]),
  willingToRelocate: z.boolean().nullable().default(null),
  workModes: z.array(z.enum(['REMOTE', 'HYBRID', 'ONSITE'])).default([]),
  employmentTypes: z.array(z.enum(['FULL_TIME', 'INTERNSHIP', 'PART_TIME', 'CONTRACT'])).default([]),
  workAuthorization: z.array(short(60)).max(10).default([]), // countries the candidate is authorized to work in
  needsSponsorship: z.boolean().nullable().default(null),
  availableFrom: short(40).nullable().default(null),
  weeklyLearningHours: z.number().int().min(0).max(80).nullable().default(null),
  excludedCompanies: z.array(short(80)).max(50).default([]),
  salary: z.object({ min: z.number().int().min(0).nullable().default(null), max: z.number().int().min(0).nullable().default(null), currency: short(8).nullable().default(null) }).optional(),
});

export const CandidateProfile = z.object({
  education: z.array(EducationItem).max(10).default([]),
  experience: z.array(ExperienceItem).max(20).default([]),
  projects: z.array(ProjectItem).max(20).default([]),
  skills: z.array(SkillItem).max(120).default([]),
  certifications: z.array(TextItem).max(30).default([]),
  achievements: z.array(TextItem).max(30).default([]),
  links: z.object({ github: short(200).nullable().default(null), linkedin: short(200).nullable().default(null), portfolio: short(200).nullable().default(null) }).default({ github: null, linkedin: null, portfolio: null }),
  preferences: Preferences.default({}),
});
export type CandidateProfile = z.infer<typeof CandidateProfile>;
export const emptyProfile = (): CandidateProfile => CandidateProfile.parse({});


/** The four states the product shows: verified (read from a repository, or confirmed by you with a reference), self-reported (your word or your resume), inferred (never used), and missing (reported separately by missingFields). */
export type Verification = 'verified' | 'self-reported' | 'inferred';
export const verificationOf = (i: { source: Source; evidenceRefs?: EvidenceRef[] | undefined }): Verification =>
  i.source === 'INFERRED' ? 'inferred' : i.source === 'GITHUB' || (i.source === 'CONFIRMED' && (i.evidenceRefs?.length ?? 0) > 0) ? 'verified' : 'self-reported';

/** Facts that count for matching. INFERRED items are shown to the user but never used to pass a requirement. */
export const counts = (i: { source: Source }) => i.source !== 'INFERRED';

// ── Resume text → structured draft (deterministic) ───────────
const HEADINGS: Record<string, RegExp> = {
  education: /^(education|academic(s| background| qualifications?)?)$/i,
  experience: /^(work |professional |relevant )?(experience|employment( history)?|internships?|work history)$/i,
  projects: /^((academic |personal |key )?projects?|project work)$/i,
  skills: /^((technical |key |core )?skills|technologies|tech stack|skills? (&|and) tools|areas of expertise)$/i,
  certifications: /^(certifications?|licenses?( & certifications?)?|courses?)$/i,
  achievements: /^(achievements?|awards?( (&|and) honou?rs)?|honou?rs|accomplishments?|extra[- ]?curricular(s| activities)?|positions of responsibility)$/i,
  summary: /^(summary|profile|objective|about( me)?|career objective)$/i,
};

export function splitSections(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = { header: [] };
  let cur = 'header';
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    const head = line.replace(/[:\-–—_*#|]+$/g, '').replace(/^[#*\s]+/, '').trim();
    const key = head.length > 0 && head.length < 40 ? Object.keys(HEADINGS).find((k) => HEADINGS[k]!.test(head)) : undefined;
    if (key) { cur = key; out[cur] ??= []; continue; }
    (out[cur] ??= []).push(line);
  }
  return out;
}

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december';
const DATE = `(?:(?:${MONTHS})\\.?\\s*,?\\s*)?(?:19|20)\\d{2}`;
const RANGE = new RegExp(`(${DATE})\\s*(?:-|–|—|to)\\s*(${DATE}|present|current|ongoing|till date)`, 'i');
const MON: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

function parseDate(s: string, now: Date): Date | null {
  if (/present|current|ongoing|till/i.test(s)) return now;
  const y = /(19|20)\d{2}/.exec(s); if (!y) return null;
  const m = /[a-z]{3,}/i.exec(s)?.[0]?.slice(0, 4).toLowerCase();
  const mi = m ? (MON[m.slice(0, 3)] ?? MON[m]) : undefined;
  return new Date(Number(y[0]), mi ?? 0, 1);
}
export function monthsBetween(a: string, b: string, now = new Date()): number | null {
  const s = parseDate(a, now), e = parseDate(b, now);
  if (!s || !e || e < s) return null;
  return Math.max(0, (e.getFullYear() - s.getFullYear()) * 12 + e.getMonth() - s.getMonth() + (e.getTime() === now.getTime() ? 0 : 1));
}

const DEGREE = /\b(b\.?\s?tech|b\.?\s?e\b\.?|bachelor(?:'s)?(?: of [a-z ]+)?|b\.?\s?sc\.?|b\.?\s?ca|b\.?\s?com|m\.?\s?tech|m\.?\s?e\b\.?|master(?:'s)?(?: of [a-z ]+)?|m\.?\s?sc\.?|m\.?\s?ca|mba|ph\.?\s?d|diploma)\b/i;
export type DegreeLevel = 0 | 1 | 2 | 3;
/** 0 unknown/diploma, 1 bachelor's, 2 master's, 3 doctorate */
export function degreeLevel(d: string | null): DegreeLevel | null {
  if (!d) return null;
  const t = d.toLowerCase();
  if (/ph\.?\s?d|doctor/.test(t)) return 3;
  if (/\bm\.?\s?(tech|e|sc|ca)\b|master|mba/.test(t)) return 2;
  if (/\bb\.?\s?(tech|e|sc|ca|com)\b|bachelor/.test(t)) return 1;
  if (/diploma/.test(t)) return 0;
  return null;
}

const SKILL_TOKENS = (line: string) => line.split(/[,;|•·●▪◦\u2022]|\s{2,}/).map((t) => t.replace(/^[\w &/+#.-]{1,25}:\s*/, '').trim()).filter((t) => t.length > 0 && t.length <= 30 && t.split(' ').length <= 3);

export function parseResume(text: string, now = new Date()): CandidateProfile {
  const sec = splitSections(text);
  const p = emptyProfile();
  const R = (evidence: string) => ({ source: 'RESUME' as const, evidence: evidence.slice(0, 300) });

  // Education
  const eduLines = sec['education'] ?? [];
  const eduText = eduLines.join('\n');
  if (eduText.trim()) {
    const deg = DEGREE.exec(eduText);
    const cgpaM = /(?:cgpa|gpa|c\.g\.p\.a)\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*(?:\/\s*(10|4)(?:\.0+)?)?/i.exec(eduText) ?? /(\d{1,2}\.\d{1,2})\s*\/\s*10\b/.exec(eduText);
    const years = [...eduText.matchAll(/\b(20[0-4]\d|19[89]\d)\b/g)].map((m) => Number(m[1]));
    const lastYear = years.length ? Math.max(...years) : null;
    const inst = eduLines.find((l) => /(university|institute|college|school|iit|nit|iiit|bits|kiit)/i.test(l)) ?? null;
    let cgpa: number | null = null;
    if (cgpaM) { const v = Number(cgpaM[1]); const scale = cgpaM[2] ? Number(cgpaM[2]) : v <= 4.0 && /gpa/i.test(cgpaM[0]) && !/cgpa/i.test(cgpaM[0]) ? 4 : 10; cgpa = scale === 4 ? Math.round(v * 2.5 * 100) / 100 : v; if (cgpa > 10) cgpa = null; }
    const field = /(?:in|of)\s+((?:computer science|information technology|electronics|electrical|mechanical|civil|data science|artificial intelligence|statistics|mathematics|business|commerce|engineering)[a-z &]*)/i.exec(eduText)?.[1]?.trim() ?? null;
    p.education.push(EducationItem.parse({
      institution: inst?.slice(0, 200) ?? null, degree: deg?.[0] ?? null, field, graduationYear: lastYear, cgpa, ...R(eduLines.slice(0, 4).join(' | ')),
    }));
  }

  // Experience: a new entry starts at a line that has a date range
  const expLines = sec['experience'] ?? [];
  let cur: z.infer<typeof ExperienceItem> | null = null;
  let prev = '';
  for (const l of expLines) {
    if (!l) continue;
    const r = RANGE.exec(l);
    if (r) {
      const head = (l.replace(RANGE, '').replace(/[|,–—-]+\s*$/, '').trim() || prev).slice(0, 200);
      const [title, company] = head.includes(' at ') ? head.split(/\s+at\s+/i) : head.split(/\s*[|,–—@]\s*|\s+-\s+/);
      cur = ExperienceItem.parse({
        title: (title ?? head).trim() || 'Role', company: company?.trim() || null, kind: /intern/i.test(head + prev) ? 'INTERNSHIP' : /(engineer|developer|analyst|manager|consultant|associate|designer|scientist)/i.test(head) ? 'JOB' : 'OTHER',
        start: r[1]!, end: r[2]!, months: monthsBetween(r[1]!, r[2]!, now), ...R(l),
      });
      p.experience.push(cur);
    } else if (cur && /^[•\-–*▪●◦\u2022]/.test(l)) cur.bullets.push(l.replace(/^[•\-–*▪●◦\u2022]\s*/, '').slice(0, 500));
    else if (!cur) prev = l;
    else if (cur.bullets.length === 0 && !cur.company && l.length < 80) cur.company = l;
    else if (cur.bullets.length) cur.bullets[cur.bullets.length - 1] += ' ' + l;
    else prev = l;
  }

  // Projects: a non-bullet short line starts a project; following lines are its description
  let proj: z.infer<typeof ProjectItem> | null = null;
  for (const l of sec['projects'] ?? []) {
    if (!l) continue;
    const bullet = /^[•\-–*▪●◦\u2022]/.test(l);
    if (!bullet && l.length < 90 && (!proj || proj.description)) {
      proj = ProjectItem.parse({ name: l.replace(/\s*[|(–—-].*$/, '').trim() || l, description: '', ...R(l) });
      p.projects.push(proj);
    } else if (proj) proj.description = (proj.description + ' ' + l.replace(/^[•\-–*▪●◦\u2022]\s*/, '')).trim().slice(0, 1500);
  }
  for (const pr of p.projects) pr.skills = SKILL_VOCAB.filter((s) => hasSkill(`${pr.name} ${pr.description}`, s));

  // Skills: only the fixed vocabulary found anywhere (with the line as evidence) plus tokens listed in the skills section
  const lines = text.split('\n');
  const seen = new Set<string>();
  const addSkill = (name: string, ev: string) => { const k = canon(name); if (seen.has(k)) return; seen.add(k); p.skills.push(SkillItem.parse({ name, ...R(ev) })); };
  for (const l of sec['skills'] ?? []) for (const t of SKILL_TOKENS(l)) addSkill(t, l);
  for (const s of SKILL_VOCAB) { const line = lines.find((l) => hasSkill(l, s)); if (line) addSkill(s, line.trim()); }

  for (const l of sec['certifications'] ?? []) if (l.length > 3) p.certifications.push(TextItem.parse({ text: l.replace(/^[•\-–*▪●◦\u2022]\s*/, ''), ...R(l) }));
  for (const l of sec['achievements'] ?? []) if (l.length > 3) p.achievements.push(TextItem.parse({ text: l.replace(/^[•\-–*▪●◦\u2022]\s*/, ''), ...R(l) }));

  const gh = /github\.com\/[A-Za-z0-9_-]+/i.exec(text)?.[0]; const li = /linkedin\.com\/in\/[A-Za-z0-9_%-]+/i.exec(text)?.[0];
  p.links = { github: gh ? `https://${gh}` : null, linkedin: li ? `https://${li}` : null, portfolio: null };
  return p;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function hasSkill(text: string, skill: string): boolean {
  const k = canon(skill);
  const names = [skill.toLowerCase(), k];
  return names.some((n) => new RegExp(`(^|[^a-z0-9+#])${escapeRe(n)}(?![a-z0-9+#])`, 'i').test(text));
}

/** Sum of dated work (not internship-only, not undated) experience, in years, one decimal. null when nothing is dated. */
export function totalExperienceYears(p: CandidateProfile, includeInternships = false): number | null {
  const items = p.experience.filter((e) => counts(e) && (includeInternships || e.kind !== 'INTERNSHIP'));
  const dated = items.filter((e) => e.months != null);
  if (!dated.length) return p.experience.length ? 0 : null;
  return Math.round((dated.reduce((s, e) => s + (e.months ?? 0), 0) / 12) * 10) / 10;
}

/** Fields the profile still lacks; shown to the user so nothing is silently assumed. */
export function missingFields(p: CandidateProfile): string[] {
  const m: string[] = [];
  const ed = p.education[0];
  if (!ed) m.push('education'); else { if (!ed.graduationYear) m.push('graduation year'); if (!ed.degree) m.push('degree'); if (ed.cgpa == null) m.push('CGPA'); }
  if (!p.skills.length) m.push('skills');
  if (!p.preferences.targetRoles.length) m.push('target roles');
  if (!p.preferences.locations.length && p.preferences.willingToRelocate == null) m.push('location preference');
  if (!p.preferences.employmentTypes.length) m.push('employment type preference');
  if (!p.preferences.workAuthorization.length) m.push('work authorization');
  return m;
}

/** Re-parse a resume without destroying what the user already confirmed or typed. */
export function mergeParsed(existing: CandidateProfile | null, parsed: CandidateProfile): CandidateProfile {
  if (!existing) return parsed;
  const keepConfirmed = <T extends { source: Source }>(old: T[], fresh: T[], key: (t: T) => string) => {
    const k = new Set(old.filter((o) => o.source === 'CONFIRMED').map(key));
    return [...old.filter((o) => o.source === 'CONFIRMED'), ...fresh.filter((f) => !k.has(key(f)))];
  };
  return {
    education: existing.education.some((e) => e.source === 'CONFIRMED') ? existing.education : parsed.education,
    experience: keepConfirmed(existing.experience, parsed.experience, (e) => `${e.title}|${e.company}`.toLowerCase()),
    projects: keepConfirmed(existing.projects, parsed.projects, (e) => e.name.toLowerCase()),
    skills: keepConfirmed(existing.skills, parsed.skills, (e) => canon(e.name)),
    certifications: keepConfirmed(existing.certifications, parsed.certifications, (e) => e.text.toLowerCase()),
    achievements: keepConfirmed(existing.achievements, parsed.achievements, (e) => e.text.toLowerCase()),
    links: { github: existing.links.github ?? parsed.links.github, linkedin: existing.links.linkedin ?? parsed.links.linkedin, portfolio: existing.links.portfolio },
    preferences: existing.preferences,
  };
}
