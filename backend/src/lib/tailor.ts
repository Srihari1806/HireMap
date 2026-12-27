import { SKILL_VOCAB } from '../ingestion/normalize.js';
import { counts, hasSkill, type CandidateProfile } from './candidate.js';
import type { JobFacts } from './eligibility.js';
import { canon, sameSkill } from './skills.js';

// Truthful tailoring. The base document contains ONLY confirmed/resume facts. Every proposed edit is a Change the user approves,
// rejects or edits; the rendered resume applies approved changes only. Rewrites are machine-checked against the original text.

export interface Bullet { id: string; text: string }
export interface ResumeDoc {
  name: string; email: string | null; links: string[]; summary: string | null; education: string[];
  experience: { id: string; title: string; company: string | null; dates: string; bullets: Bullet[] }[];
  projects: { id: string; name: string; skills: string[]; bullets: Bullet[] }[];
  skills: string[]; certifications: string[]; achievements: string[];
}

export type ChangeKind = 'SUMMARY' | 'SKILLS_ORDER' | 'PROJECTS_ORDER' | 'BULLETS_ORDER' | 'REWRITE';
export type ChangeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EDITED';
export interface Change {
  id: string; kind: ChangeKind; section: string; target: string;
  original: string; suggested: string; reason: string; evidence: string[];
  order?: string[]; // new order, for *_ORDER kinds (skill names or ids)
  status: ChangeStatus; editedText?: string; warnings: string[]; source: 'RULES' | 'AI';
}

export function buildBaseDoc(p: CandidateProfile, who: { name: string; email: string | null }): ResumeDoc {
  const edu = p.education.filter(counts).map((e) => [e.degree, e.field && `in ${e.field}`].filter(Boolean).join(' ') + [e.institution && `, ${e.institution}`, e.graduationYear && ` (${e.graduationYear})`, e.cgpa != null && ` · CGPA ${e.cgpa}/10`].filter(Boolean).join('')).filter((x) => x.trim());
  return {
    name: who.name, email: who.email, links: [p.links.github, p.links.linkedin, p.links.portfolio].filter((x): x is string => !!x), summary: null, education: edu,
    experience: p.experience.filter(counts).map((e, i) => ({ id: `e${i}`, title: e.title, company: e.company, dates: [e.start, e.end].filter(Boolean).join(' – '), bullets: e.bullets.map((b, j) => ({ id: `e${i}b${j}`, text: b })) })),
    projects: p.projects.filter(counts).map((x, i) => ({ id: `p${i}`, name: x.name, skills: x.skills, bullets: x.description ? [{ id: `p${i}b0`, text: x.description }] : [] })),
    skills: p.skills.filter(counts).map((s) => s.name),
    certifications: p.certifications.filter(counts).map((c) => c.text), achievements: p.achievements.filter(counts).map((c) => c.text),
  };
}

const jobSkills = (j: JobFacts) => ({ req: j.requiredSkills, pref: j.preferredSkills });
const inList = (list: string[], s: string) => list.some((x) => sameSkill(x, s));
const stable = <T>(arr: T[], score: (t: T) => number) => arr.map((t, i) => ({ t, i, s: score(t) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.t);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Edits that need no AI: reordering and a summary assembled only from confirmed facts. */
export function proposeDeterministic(doc: ResumeDoc, p: CandidateProfile, job: JobFacts): Change[] {
  const { req, pref } = jobSkills(job);
  const out: Change[] = [];
  const mk = (c: Omit<Change, 'status' | 'warnings' | 'source'>): Change => ({ ...c, status: 'PENDING', warnings: [], source: 'RULES' });

  const skills = stable(doc.skills, (s) => (inList(req, s) ? 2 : inList(pref, s) ? 1 : 0));
  if (!same(skills, doc.skills)) out.push(mk({ id: 'skills-order', kind: 'SKILLS_ORDER', section: 'Skills', target: 'skills', original: doc.skills.join(', '), suggested: skills.join(', '), order: skills, reason: 'Skills the posting asks for are listed first. No skill is added or removed.', evidence: [] }));

  const relevance = (text: string) => [...req, ...pref].filter((s) => hasSkill(text, s)).length;
  const projects = stable(doc.projects, (x) => relevance(`${x.name} ${x.skills.join(' ')} ${x.bullets.map((b) => b.text).join(' ')}`));
  if (!same(projects.map((x) => x.id), doc.projects.map((x) => x.id))) out.push(mk({ id: 'projects-order', kind: 'PROJECTS_ORDER', section: 'Projects', target: 'projects', original: doc.projects.map((x) => x.name).join(' → '), suggested: projects.map((x) => x.name).join(' → '), order: projects.map((x) => x.id), reason: 'Projects that use more of the posting\'s skills come first.', evidence: projects.slice(0, 2).map((x) => x.name) }));

  for (const e of doc.experience) {
    const sorted = stable(e.bullets, (b) => relevance(b.text));
    if (!same(sorted.map((b) => b.id), e.bullets.map((b) => b.id))) out.push(mk({ id: `bullets-${e.id}`, kind: 'BULLETS_ORDER', section: `Experience: ${e.title}`, target: e.id, original: e.bullets.map((b) => `• ${b.text}`).join('\n'), suggested: sorted.map((b) => `• ${b.text}`).join('\n'), order: sorted.map((b) => b.id), reason: 'Bullets that mention the posting\'s skills move up. Wording is unchanged.', evidence: [] }));
  }

  // Summary: only facts from the profile, only skills the profile evidences AND the posting asks for.
  const matched = [...req, ...pref].filter((s) => doc.skills.some((k) => sameSkill(k, s))).filter((s, i, a) => a.findIndex((x) => sameSkill(x, s)) === i).slice(0, 6);
  const ed = p.education.filter(counts)[0];
  if (!doc.summary && (matched.length || ed)) {
    const bits: string[] = [];
    if (ed?.degree) bits.push(`${ed.degree}${ed.field ? ` in ${ed.field}` : ''}${ed.graduationYear ? `, ${ed.graduationYear}` : ''}`);
    if (matched.length) bits.push(`hands-on with ${matched.join(', ')}`);
    if (doc.projects.length) bits.push(`${doc.projects.length} project${doc.projects.length > 1 ? 's' : ''} including ${doc.projects[0]!.name}`);
    const text = bits.join('; ') + '.';
    out.push(mk({ id: 'summary', kind: 'SUMMARY', section: 'Summary', target: 'summary', original: '(none)', suggested: text.charAt(0).toUpperCase() + text.slice(1), reason: 'Built from your confirmed profile; names only skills you evidence that this posting asks for.', evidence: matched.map((m) => doc.skills.find((k) => sameSkill(k, m)) ?? m) }));
  }
  return out;
}

// ── Truthfulness check for AI-written text ────────────────────
const NUM = /\d+(?:[.,]\d+)?%?/g;
const STOP = new Set(['I', 'The', 'A', 'An', 'And', 'In', 'On', 'At', 'To', 'For', 'With', 'Of']);
export interface Verdict { ok: boolean; violations: string[] }
/** The rewrite may rephrase, but may not introduce numbers, known skills, or proper nouns absent from `source`. */
export function verifyRewrite(source: string, rewritten: string, opts: { maxGrowth?: number } = {}): Verdict {
  const v: string[] = [];
  const t = rewritten.trim();
  if (!t) return { ok: false, violations: ['empty text'] };
  if (t.length > Math.max(source.length * (opts.maxGrowth ?? 1.6), source.length + 40)) v.push('much longer than the original');
  const srcNums = new Set(source.match(NUM) ?? []);
  for (const n of t.match(NUM) ?? []) if (!srcNums.has(n)) v.push(`new number "${n}"`);
  for (const s of SKILL_VOCAB) if (hasSkill(t, s) && !hasSkill(source, s)) v.push(`new skill "${s}"`);
  const srcLower = source.toLowerCase();
  const words = t.split(/\s+/);
  words.forEach((w, i) => {
    const c = w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
    if (i > 0 && /^[A-Z][a-zA-Z]{2,}$/.test(c) && !STOP.has(c) && !srcLower.includes(c.toLowerCase()) && !SKILL_VOCAB.some((s) => canon(s) === canon(c))) v.push(`new name "${c}"`);
  });
  return { ok: v.length === 0, violations: [...new Set(v)] };
}

/** Same checks for free text built from several facts (summary edits, cover letters). `corpus` is every confirmed fact joined. */
export function verifyAgainstCorpus(text: string, corpus: string, allow: string[] = []): Verdict {
  const v: string[] = [];
  const nums = new Set([...(corpus.match(NUM) ?? []), ...allow.flatMap((a) => a.match(NUM) ?? [])]);
  for (const n of text.match(NUM) ?? []) if (!nums.has(n)) v.push(`number "${n}" is not in your profile`);
  const allowText = allow.join(' ');
  for (const s of SKILL_VOCAB) if (hasSkill(text, s) && !hasSkill(corpus, s) && !hasSkill(allowText, s)) v.push(`skill "${s}" is not in your profile`);
  return { ok: v.length === 0, violations: [...new Set(v)] };
}

export const corpusOf = (p: CandidateProfile): string => [
  ...p.skills.filter(counts).map((s) => s.name), ...p.education.filter(counts).map((e) => `${e.degree ?? ''} ${e.field ?? ''} ${e.institution ?? ''} ${e.graduationYear ?? ''} ${e.cgpa ?? ''}`),
  ...p.experience.filter(counts).flatMap((e) => [e.title, e.company ?? '', ...e.bullets]), ...p.projects.filter(counts).flatMap((x) => [x.name, x.description, ...x.skills]),
  ...p.certifications.filter(counts).map((c) => c.text), ...p.achievements.filter(counts).map((c) => c.text),
].join('\n');

export type Rewriter = (items: Bullet[]) => Promise<{ id: string; text: string }[]>;
/** Ask `rewrite` (an AI call) for rephrasings, then keep only those that pass verification. Rejected ones are returned with the reason. */
export async function proposeRewrites(doc: ResumeDoc, job: JobFacts, rewrite: Rewriter, limit = 8): Promise<{ changes: Change[]; rejected: { id: string; reason: string }[] }> {
  const { req, pref } = jobSkills(job);
  const all = [...doc.experience.flatMap((e) => e.bullets.map((b) => ({ b, where: `Experience: ${e.title}` }))), ...doc.projects.flatMap((x) => x.bullets.map((b) => ({ b, where: `Project: ${x.name}` })))];
  const score = (t: string) => [...req, ...pref].filter((s) => hasSkill(t, s)).length;
  const pick = stable(all, (x) => score(x.b.text)).slice(0, limit);
  if (!pick.length) return { changes: [], rejected: [] };
  const got = await rewrite(pick.map((x) => x.b));
  const byId = new Map(pick.map((x) => [x.b.id, x]));
  const changes: Change[] = [], rejected: { id: string; reason: string }[] = [];
  for (const r of got) {
    const src = byId.get(r.id);
    if (!src) { rejected.push({ id: r.id, reason: 'unknown bullet id' }); continue; }
    const text = r.text.trim();
    if (text === src.b.text.trim()) continue;
    const ver = verifyRewrite(src.b.text, text);
    if (!ver.ok) { rejected.push({ id: r.id, reason: ver.violations.join('; ') }); continue; }
    const aligned = [...req, ...pref].filter((s) => hasSkill(text, s) && hasSkill(src.b.text, s));
    changes.push({ id: `rewrite-${r.id}`, kind: 'REWRITE', section: src.where, target: r.id, original: src.b.text, suggested: text, evidence: [src.b.text], status: 'PENDING', warnings: [], source: 'AI',
      reason: aligned.length ? `Rephrased to foreground ${aligned.join(', ')}, which this posting asks for and your original already states.` : 'Rephrased for clarity; no new facts. Checked: no new numbers, skills or names.' });
  }
  return { changes, rejected };
}

/** Render the final document: approved/edited changes only. Pending and rejected changes leave the original untouched. */
export function applyChanges(base: ResumeDoc, changes: Change[]): ResumeDoc {
  const d: ResumeDoc = structuredClone(base);
  for (const c of changes) {
    if (c.status !== 'APPROVED' && c.status !== 'EDITED') continue;
    const text = c.status === 'EDITED' ? (c.editedText ?? c.suggested) : c.suggested;
    if (c.kind === 'SUMMARY') d.summary = text;
    else if (c.kind === 'SKILLS_ORDER' && c.order) d.skills = [...c.order.filter((s) => d.skills.includes(s)), ...d.skills.filter((s) => !c.order!.includes(s))];
    else if (c.kind === 'PROJECTS_ORDER' && c.order) d.projects = [...c.order.map((id) => d.projects.find((x) => x.id === id)).filter((x): x is ResumeDoc['projects'][number] => !!x), ...d.projects.filter((x) => !c.order!.includes(x.id))];
    else if (c.kind === 'BULLETS_ORDER' && c.order) { const e = d.experience.find((x) => x.id === c.target); if (e) e.bullets = [...c.order.map((id) => e.bullets.find((b) => b.id === id)).filter((b): b is Bullet => !!b), ...e.bullets.filter((b) => !c.order!.includes(b.id))]; }
    else if (c.kind === 'REWRITE') for (const e of [...d.experience, ...d.projects]) for (const b of e.bullets) if (b.id === c.target) b.text = text;
  }
  return d;
}

/** Warnings for text the user typed themselves. Never blocks: it is their résumé, but they are told what is unsupported. */
export function warnOnEdit(c: Change, text: string, corpus: string): string[] {
  const v = c.kind === 'REWRITE' ? verifyRewrite(c.original, text, { maxGrowth: 2 }) : verifyAgainstCorpus(text, corpus);
  return v.ok ? [] : v.violations.map((x) => `Not supported by your profile: ${x}`);
}

export function renderLines(d: ResumeDoc): { text: string; size: number; bold?: boolean; gap?: number }[] {
  const L: { text: string; size: number; bold?: boolean; gap?: number }[] = [];
  const head = (t: string) => L.push({ text: t.toUpperCase(), size: 10.5, bold: true, gap: 8 });
  L.push({ text: d.name, size: 17, bold: true });
  const contact = [d.email, ...d.links].filter(Boolean).join('  |  ');
  if (contact) L.push({ text: contact, size: 9.5 });
  if (d.summary) { head('Summary'); L.push({ text: d.summary, size: 10 }); }
  if (d.education.length) { head('Education'); d.education.forEach((e) => L.push({ text: e, size: 10 })); }
  if (d.experience.length) { head('Experience'); for (const e of d.experience) { L.push({ text: [e.title, e.company].filter(Boolean).join(', ') + (e.dates ? `  (${e.dates})` : ''), size: 10, bold: true, gap: 3 }); e.bullets.forEach((b) => L.push({ text: `- ${b.text}`, size: 10 })); } }
  if (d.projects.length) { head('Projects'); for (const x of d.projects) { L.push({ text: x.name, size: 10, bold: true, gap: 3 }); x.bullets.forEach((b) => L.push({ text: `- ${b.text}`, size: 10 })); } }
  if (d.skills.length) { head('Skills'); L.push({ text: d.skills.join(', '), size: 10 }); }
  if (d.certifications.length) { head('Certifications'); d.certifications.forEach((c) => L.push({ text: `- ${c}`, size: 10 })); }
  if (d.achievements.length) { head('Achievements'); d.achievements.forEach((c) => L.push({ text: `- ${c}`, size: 10 })); }
  return L;
}
