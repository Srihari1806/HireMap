import { counts, type CandidateProfile } from './candidate.js';

// Assisted form filling, decision layer. Pure: takes field descriptors (extracted from a page by the browser adapter) and the
// candidate's confirmed facts, and returns a plan. It never submits; submission is a separate, explicitly confirmed step.

export interface FieldDescriptor { id: string; selector: string; label: string; name?: string; type: 'text' | 'email' | 'tel' | 'url' | 'number' | 'textarea' | 'select' | 'file' | 'checkbox' | 'radio' | 'password' | 'other'; required: boolean; options?: string[] }
export type Source = 'PROFILE' | 'DRAFT' | 'RESUME_FILE' | 'USER';
export interface FillAction { fieldId: string; selector: string; label: string; action: 'fill' | 'select' | 'upload' | 'check'; value: string; source: Source; evidence: string }
export interface PlanIssue { fieldId: string; label: string; required: boolean; reason: string }
export interface FillPlan { actions: FillAction[]; missing: PlanIssue[]; uncertain: PlanIssue[]; handoff: string[]; canReviewAndSubmit: boolean }

export interface FillInput {
  fields: FieldDescriptor[]; page?: { text?: string; hasCaptcha?: boolean };
  who: { name: string; email: string | null; phone?: string | null };
  profile: CandidateProfile; screening: { question: string; answer: string | null }[]; coverLetter: string | null; resumeFile: string | null;
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !['the', 'and', 'you', 'your', 'are', 'for', 'with', 'what', 'this', 'please'].includes(w)));
export function similarity(a: string, b: string): number {
  const A = words(a), B = words(b); if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

const CAPTCHA = /captcha|i am not a robot|i'm not a robot|verify you are human|human verification|cloudflare turnstile/i;
const SENSITIVE = /password|social security|ssn|aadhaar|passport|date of birth|gender|ethnic|race|disabilit|veteran|marital|religio|caste|bank|salary|compensation|ctc/i;

type Rule = { re: RegExp; get: (i: FillInput) => { value: string; evidence: string } | null };
const edu = (i: FillInput) => i.profile.education.filter(counts).find((e) => e.graduationYear != null) ?? i.profile.education.filter(counts)[0];
const RULES: Rule[] = [
  { re: /^(full )?name$|your name|full name/i, get: (i) => i.who.name ? { value: i.who.name, evidence: 'Account name' } : null },
  { re: /first name|given name/i, get: (i) => i.who.name ? { value: i.who.name.split(/\s+/)[0]!, evidence: 'Account name' } : null },
  { re: /last name|surname|family name/i, get: (i) => i.who.name.split(/\s+/).length > 1 ? { value: i.who.name.split(/\s+/).slice(1).join(' '), evidence: 'Account name' } : null },
  { re: /e-?mail/i, get: (i) => i.who.email ? { value: i.who.email, evidence: 'Account email' } : null },
  { re: /phone|mobile|contact number/i, get: (i) => i.who.phone ? { value: i.who.phone, evidence: 'Account phone' } : null },
  { re: /github/i, get: (i) => i.profile.links.github ? { value: i.profile.links.github, evidence: 'Profile link' } : null },
  { re: /linkedin/i, get: (i) => i.profile.links.linkedin ? { value: i.profile.links.linkedin, evidence: 'Profile link' } : null },
  { re: /portfolio|personal (web)?site|website/i, get: (i) => i.profile.links.portfolio ? { value: i.profile.links.portfolio, evidence: 'Profile link' } : null },
  { re: /(graduation|passing|pass[- ]?out).{0,12}year|year of (graduation|passing)/i, get: (i) => { const e = edu(i); return e?.graduationYear ? { value: String(e.graduationYear), evidence: `Education: ${e.graduationYear}` } : null; } },
  { re: /\b(cgpa|gpa)\b/i, get: (i) => { const e = edu(i); return e?.cgpa != null ? { value: String(e.cgpa), evidence: `Education: CGPA ${e.cgpa}` } : null; } },
  { re: /college|university|institut|school/i, get: (i) => { const e = edu(i); return e?.institution ? { value: e.institution, evidence: 'Education' } : null; } },
  { re: /degree|qualification/i, get: (i) => { const e = edu(i); return e?.degree ? { value: e.degree, evidence: 'Education' } : null; } },
  { re: /current (location|city)|city|location/i, get: (i) => i.profile.preferences.locations[0] ? { value: i.profile.preferences.locations[0], evidence: 'Preferred location (confirm it is your current city)' } : null },
];

/** Build the plan. Order of authority per field: sensitive check → file → profile rule → approved screening answer → cover letter → missing. */
export function planFill(i: FillInput): FillPlan {
  const plan: FillPlan = { actions: [], missing: [], uncertain: [], handoff: [], canReviewAndSubmit: false };
  if (i.page?.hasCaptcha || CAPTCHA.test(i.page?.text ?? '') || i.fields.some((f) => CAPTCHA.test(`${f.label} ${f.name ?? ''}`))) plan.handoff.push('A CAPTCHA or human-verification step is present. HireMap does not bypass it; complete the form yourself.');
  const used = new Set<string>();
  for (const f of i.fields) {
    const issue = (reason: string, bucket: 'missing' | 'uncertain') => plan[bucket].push({ fieldId: f.id, label: f.label, required: f.required, reason });
    const label = `${f.label} ${f.name ?? ''}`.trim();
    if (f.type === 'password') { plan.handoff.push(`"${f.label}" is a password field. HireMap never enters passwords.`); continue; }
    if (SENSITIVE.test(label)) { issue('Sensitive or personal field: HireMap does not fill this. Answer it yourself.', f.required ? 'missing' : 'uncertain'); continue; }
    if (f.type === 'file') {
      if (/cover/i.test(label)) { issue('Upload a cover letter file yourself (HireMap provides the text, not a file).', 'uncertain'); continue; }
      if (i.resumeFile) plan.actions.push({ fieldId: f.id, selector: f.selector, label: f.label, action: 'upload', value: i.resumeFile, source: 'RESUME_FILE', evidence: 'Approved resume version' });
      else issue('No approved resume file is available.', 'missing');
      continue;
    }
    if (f.type === 'textarea' && /cover letter|why .*(us|company|role)|motivation/i.test(label) && i.coverLetter && /cover/i.test(label)) {
      plan.actions.push({ fieldId: f.id, selector: f.selector, label: f.label, action: 'fill', value: i.coverLetter, source: 'DRAFT', evidence: 'Approved cover letter' }); continue;
    }
    // Screening question: best approved answer by wording similarity; below the bar it is uncertain, never guessed.
    const best = i.screening.filter((s) => s.answer?.trim() && !used.has(s.question)).map((s) => ({ s, sim: similarity(label, s.question) })).sort((a, b) => b.sim - a.sim)[0];
    const rule = RULES.find((r) => r.re.test(f.label) || (f.name ? r.re.test(f.name) : false));
    const fromRule = rule?.get(i) ?? null;
    if (fromRule && (!best || best.sim < 0.8)) {
      if (f.type === 'select' && f.options && !f.options.some((o) => o.toLowerCase() === fromRule.value.toLowerCase())) { issue(`Value "${fromRule.value}" is not among the options.`, 'uncertain'); continue; }
      plan.actions.push({ fieldId: f.id, selector: f.selector, label: f.label, action: f.type === 'select' ? 'select' : 'fill', value: fromRule.value, source: 'PROFILE', evidence: fromRule.evidence }); continue;
    }
    if (best && best.sim >= 0.6) {
      const a = best.s.answer!.trim();
      if (f.type === 'select' && f.options && !f.options.some((o) => o.toLowerCase() === a.toLowerCase())) { issue(`Your answer "${a}" does not match any option: ${f.options.join(', ')}.`, 'uncertain'); continue; }
      if (f.type === 'checkbox' && !/^(yes|true)$/i.test(a)) { continue; }
      used.add(best.s.question);
      plan.actions.push({ fieldId: f.id, selector: f.selector, label: f.label, action: f.type === 'select' ? 'select' : f.type === 'checkbox' ? 'check' : 'fill', value: a, source: 'DRAFT', evidence: `Your approved answer to "${best.s.question}"` }); continue;
    }
    if (best && best.sim >= 0.35) { issue(`Possibly the same as your answer to "${best.s.question}", but not sure enough to use it.`, 'uncertain'); continue; }
    if (f.required) issue(fromRule === null && rule ? 'Your profile does not have this fact.' : 'No answer prepared for this question.', 'missing');
    else issue('Optional and not prepared; left blank.', 'uncertain');
  }
  plan.canReviewAndSubmit = plan.handoff.length === 0 && plan.missing.every((m) => !m.required);
  return plan;
}

// ── The controlled ATS-style test form, rendered from one field list so the plan and the page cannot drift ──
export const TEST_FORM_FIELDS: FieldDescriptor[] = [
  { id: 'name', selector: '#name', label: 'Full name', type: 'text', required: true },
  { id: 'email', selector: '#email', label: 'Email', type: 'email', required: true },
  { id: 'phone', selector: '#phone', label: 'Phone', type: 'tel', required: true },
  { id: 'github', selector: '#github', label: 'GitHub URL', type: 'url', required: false },
  { id: 'gradyear', selector: '#gradyear', label: 'Graduation year', type: 'number', required: true },
  { id: 'resume', selector: '#resume', label: 'Resume (PDF)', type: 'file', required: true },
  { id: 'auth', selector: '#auth', label: 'Are you legally authorized to work in India?', type: 'select', required: true, options: ['Yes', 'No'] },
  { id: 'why', selector: '#why', label: 'Why do you want this role?', type: 'textarea', required: true },
];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function testFormHtml(): string {
  const row = (f: FieldDescriptor) => {
    const a = `id="${f.id}" name="${f.id}"${f.required ? ' required' : ''}`;
    const ctl = f.type === 'textarea' ? `<textarea ${a} rows="4"></textarea>` : f.type === 'select' ? `<select ${a}><option value=""></option>${(f.options ?? []).map((o) => `<option>${esc(o)}</option>`).join('')}</select>` : `<input ${a} type="${f.type}">`;
    return `<p><label for="${f.id}">${esc(f.label)}${f.required ? ' *' : ''}</label><br>${ctl}</p>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>HireMap controlled test application form</title></head><body><h1>Test application (controlled form, not a real employer)</h1><form id="apply" method="post" action="/api/apply/test-form/submit">${TEST_FORM_FIELDS.map(row).join('')}<button type="submit">Submit application</button></form></body></html>`;
}
