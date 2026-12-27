// Deterministic, explainable resume compatibility scoring.
// This is HireMap's own estimate of keyword/structure coverage. It is NOT an employer ATS score
// and says nothing about the probability of an interview.

export interface AtsInput {
  resumeText: string;
  requiredKeywords?: string[];
  preferredKeywords?: string[];
}

export interface AtsResult {
  /** For each matched keyword, the resume line that supports it. */
  evidence?: Record<string, string>;
  /** Formatting findings that can hurt parsing; empty when none were detected. */
  formatting?: string[];
  basis: 'job-keywords' | 'structure-only';
  overall: number | null;
  keywordScore: number | null;
  sectionScore: number;
  requiredMatched: string[];
  requiredMissing: string[];
  preferredMatched: string[];
  preferredMissing: string[];
  sections: Record<'contact' | 'education' | 'experience' | 'projects' | 'skills', boolean>;
  notes: string[];
}

import { canon } from './skills.js';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function normalizeKeyword(k: string): string {
  return k.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function containsKeyword(textLower: string, keyword: string): boolean {
  const k = normalizeKeyword(keyword);
  if (!k) return false;
  const c = canon(k);
  if (c !== k && containsKeyword(textLower, c)) return true;
  // Boundaries that tolerate skills such as "c++", "c#", "node.js".
  const re = new RegExp(`(^|[^a-z0-9+#])${escapeRe(k)}(?![a-z0-9+#])`, 'i');
  return re.test(textLower);
}

const SECTION_PATTERNS: Record<keyof AtsResult['sections'], RegExp> = {
  contact: /(@[a-z0-9-]+\.[a-z]{2,})|(\+?\d[\d\s-]{8,}\d)|linkedin\.com|github\.com/i,
  education: /\beducation\b|\bb\.?tech\b|\bbachelor|\bm\.?tech\b|\bcgpa\b|\buniversity\b|\bcollege\b/i,
  experience: /\bexperience\b|\binternship\b|\bwork history\b|\bemployment\b/i,
  projects: /\bprojects?\b/i,
  skills: /\bskills?\b|\btechnologies\b|\btech stack\b/i,
};

export function scoreResume(input: AtsInput): AtsResult {
  const text = input.resumeText.toLowerCase();
  const dedupe = (a: string[] = []) => [...new Map(a.map((k) => [normalizeKeyword(k), k.trim()])).values()].filter(Boolean);
  const required = dedupe(input.requiredKeywords);
  const preferred = dedupe(input.preferredKeywords).filter(
    (p) => !required.some((r) => normalizeKeyword(r) === normalizeKeyword(p)),
  );

  const split = (list: string[]) => ({
    matched: list.filter((k) => containsKeyword(text, k)),
    missing: list.filter((k) => !containsKeyword(text, k)),
  });
  const req = split(required);
  const pref = split(preferred);

  const sections = Object.fromEntries(
    Object.entries(SECTION_PATTERNS).map(([k, re]) => [k, re.test(input.resumeText)]),
  ) as AtsResult['sections'];
  const sectionScore = Math.round(
    (Object.values(sections).filter(Boolean).length / Object.keys(sections).length) * 100,
  );

  const notes: string[] = [];
  if (input.resumeText.trim().length < 400) notes.push('Very little text was extracted; the file may be image-based or empty.');
  for (const [name, present] of Object.entries(sections)) {
    if (!present) notes.push(`No "${name}" section detected.`);
  }

  if (required.length === 0 && preferred.length === 0) {
    return {
      basis: 'structure-only', overall: null, keywordScore: null, sectionScore,
      requiredMatched: [], requiredMissing: [], preferredMatched: [], preferredMissing: [], sections,
      formatting: formatChecks(input.resumeText), notes: [...notes, 'No job keywords supplied, so only resume structure was evaluated.'],
    };
  }

  const reqCov = required.length ? req.matched.length / required.length : null;
  const prefCov = preferred.length ? pref.matched.length / preferred.length : null;
  // Weights: required 60, preferred 20, structure 20. Missing groups redistribute to the others.
  const parts: Array<[number, number]> = [[sectionScore / 100, 20]];
  if (reqCov !== null) parts.push([reqCov, 60]);
  if (prefCov !== null) parts.push([prefCov, 20]);
  const totalW = parts.reduce((s, [, w]) => s + w, 0);
  const overall = Math.round((parts.reduce((s, [v, w]) => s + v * w, 0) / totalW) * 100);
  const kwParts = parts.filter((_, i) => i > 0);
  const kwW = kwParts.reduce((s, [, w]) => s + w, 0);
  const keywordScore = Math.round((kwParts.reduce((s, [v, w]) => s + v * w, 0) / kwW) * 100);

  const lines = input.resumeText.split('\n');
  const evidence: Record<string, string> = {};
  for (const k of [...req.matched, ...pref.matched]) {
    const l = lines.find((x) => containsKeyword(x.toLowerCase(), k));
    if (l) evidence[k] = l.trim().slice(0, 200);
  }
  return {
    basis: 'job-keywords', overall, keywordScore, sectionScore, evidence, formatting: formatChecks(input.resumeText),
    requiredMatched: req.matched, requiredMissing: req.missing,
    preferredMatched: pref.matched, preferredMissing: pref.missing, sections, notes,
  };
}

/** Plain-text formatting signals that commonly break resume parsers. Heuristics, not guarantees. */
export function formatChecks(text: string): string[] {
  const out: string[] = [];
  const lines = text.split('\n').filter((l) => l.trim());
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 150) out.push('Under 150 words extracted; the file may be image-based or very sparse.');
  if (words > 1100) out.push('Over 1,100 words; most single-page resumes are shorter.');
  const bullets = lines.filter((l) => /^\s*[•\-–*▪●◦\u2022]/.test(l)).length;
  if (lines.length > 12 && bullets < 3) out.push('Few bullet points detected; experience is easier to scan as bullets.');
  const columnish = lines.filter((l) => /\S {4,}\S/.test(l)).length;
  if (lines.length > 12 && columnish / lines.length > 0.35) out.push('Many lines contain wide gaps, which often means multi-column or table layouts that parsers read out of order.');
  if (!/(19|20)\d{2}/.test(text)) out.push('No years found; dates help parsers place education and experience.');
  const nonAscii = (text.match(/[^\x00-\x7F]/g) ?? []).length;
  if (words && nonAscii / text.length > 0.05) out.push('A high share of unusual characters; check fonts and icons.');
  return out;
}
