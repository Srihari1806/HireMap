import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../middleware/errorHandler.js';
import { draftsLeft, isTransient, transition, withRetry, type RunAction, type RunStatus } from '../lib/workflow.js';
import { buildGps, carryDone, compareTracks } from '../lib/gps.js';
import { TEST_FORM_FIELDS, planFill, similarity, testFormHtml, type FieldDescriptor, type FillInput } from '../lib/formfill.js';
import { profile } from './fixtures.js';

// ── Workflow state machine ────────────────────────────────────
const code = (fn: () => unknown) => { try { fn(); return 0; } catch (e) { return (e as AppError).statusCode; } };
test('transitions: allowed moves', () => {
  const ok: [RunStatus, RunAction, RunStatus][] = [['RUNNING', 'pause', 'PAUSED'], ['PAUSED', 'resume', 'RUNNING'], ['RUNNING', 'cancel', 'CANCELLED'], ['PAUSED', 'cancel', 'CANCELLED'], ['WAITING_APPROVAL', 'cancel', 'CANCELLED'], ['FAILED', 'retry', 'RUNNING'], ['WAITING_APPROVAL', 'approve', 'RUNNING'], ['WAITING_APPROVAL', 'reject', 'REJECTED']];
  for (const [from, a, to] of ok) assert.equal(transition(from, a), to);
});
test('transitions: nothing leaves a finished run, and approval cannot be skipped', () => {
  for (const s of ['DONE', 'CANCELLED', 'REJECTED', 'STOPPED'] as RunStatus[]) for (const a of ['pause', 'resume', 'cancel', 'retry', 'approve'] as RunAction[]) assert.equal(code(() => transition(s, a)), 409, `${s}/${a}`);
  assert.equal(code(() => transition('RUNNING', 'approve')), 409);
  assert.equal(code(() => transition('PAUSED', 'approve')), 409);
  assert.equal(code(() => transition('DONE', 'retry')), 409);
  assert.equal(code(() => transition('WAITING_APPROVAL', 'resume')), 409);
});
test('retry policy: transient errors retried with backoff, policy refusals never', async () => {
  const sleeps: number[] = []; const sleep = async (ms: number) => { sleeps.push(ms); };
  let n = 0;
  const r = await withRetry(async () => { if (++n < 3) throw new Error('fetch failed'); return 'ok'; }, { sleep });
  assert.equal(r.value, 'ok'); assert.equal(r.attempts.length, 3); assert.deepEqual(sleeps, [500, 1000]);
  for (const status of [403, 429, 402, 423, 400, 502]) { let c = 0; await assert.rejects(withRetry(async () => { c++; throw new AppError('no', status); }, { sleep })); assert.equal(c, 1, `status ${status} must not retry`); }
  let c = 0; await assert.rejects(withRetry(async () => { c++; throw new AppError('down', 503); }, { sleep, max: 3 })); assert.equal(c, 3);
  assert.equal(isTransient(new Error('ETIMEDOUT')), true); assert.equal(isTransient(new Error('bad input')), false);
});
test('daily draft cap never goes negative', () => { assert.equal(draftsLeft(5, 2), 3); assert.equal(draftsLeft(5, 9), 0); });

// ── Career GPS ────────────────────────────────────────────────
const jobs = [
  { id: 'a', title: 'Data Analyst', company: 'X', requiredSkills: ['SQL', 'Tableau', 'Python'] },
  { id: 'b', title: 'Data Analyst', company: 'Y', requiredSkills: ['SQL', 'Power BI', 'Statistics'] },
  { id: 'c', title: 'Data Analyst', company: 'Z', requiredSkills: ['sql', 'Tableau'] },
];
test('GPS: only missing skills, ranked by real demand, with the listings as evidence', () => {
  const g = buildGps({ have: ['Python'], jobs, targetRole: 'Data Analyst', weeklyHours: 10 });
  const sql = g.nodes.find((n) => n.id === 'sql')!;
  assert.equal(sql.demand, 3); assert.deepEqual(sql.listings.map((l) => l.id).sort(), ['a', 'b', 'c']);
  assert.ok(!g.nodes.some((n) => n.id === 'python'), 'a skill the candidate has is not a node');
  assert.ok(g.nodes.every((n) => n.demand > 0 || g.edges.some((e) => e.source === n.id)), 'every node is demanded or a prerequisite of one');
  assert.match(sql.why, /3 of 3/);
});
test('GPS: prerequisites the candidate lacks are added, ordered first, and linked', () => {
  const g = buildGps({ have: [], jobs: [{ id: 'a', title: 'ML', company: 'X', requiredSkills: ['Pytorch'] }], targetRole: 'ML', weeklyHours: 10 });
  const ids = g.nodes.map((n) => n.id);
  assert.deepEqual(['python', 'statistics', 'machine learning', 'deep learning', 'pytorch'].every((i) => ids.includes(i)), true);
  assert.ok(ids.indexOf('python') < ids.indexOf('machine learning') && ids.indexOf('machine learning') < ids.indexOf('deep learning') && ids.indexOf('deep learning') < ids.indexOf('pytorch'));
  assert.ok(g.edges.some((e) => e.source === 'deep learning' && e.target === 'pytorch'));
  assert.equal(g.nodes.find((n) => n.id === 'python')!.level, 'FOUNDATION'); assert.equal(g.nodes.find((n) => n.id === 'pytorch')!.level, 'ADVANCED');
  assert.ok(g.nodes.find((n) => n.id === 'machine learning')!.why.includes('prerequisite'));
});
test('GPS: a prerequisite the candidate already has is not added', () => {
  const g = buildGps({ have: ['Python', 'Statistics'], jobs: [{ id: 'a', title: 'ML', company: 'X', requiredSkills: ['Machine Learning'] }], targetRole: 'ML', weeklyHours: 5 });
  assert.deepEqual(g.nodes.map((n) => n.id), ['machine learning']);
});
test('GPS: weeks follow weekly hours; hours assumed are disclosed; completion survives a rebuild; deterministic; no resources invented', () => {
  const fast = buildGps({ have: [], jobs, targetRole: 'DA', weeklyHours: 40 }), slow = buildGps({ have: [], jobs, targetRole: 'DA', weeklyHours: 5 });
  assert.ok(Math.max(...slow.nodes.map((n) => n.week)) > Math.max(...fast.nodes.map((n) => n.week)));
  assert.equal(buildGps({ have: [], jobs, targetRole: 'DA', weeklyHours: null }).basis.weeklyHoursAssumed, true);
  const g = buildGps({ have: [], jobs, targetRole: 'DA', weeklyHours: 10, done: ['sql'] });
  assert.equal(g.nodes.find((n) => n.id === 'sql')!.status, 'DONE');
  assert.deepEqual(carryDone(g.nodes), ['sql']);
  assert.deepEqual(buildGps({ have: [], jobs, targetRole: 'DA', weeklyHours: 10 }), buildGps({ have: [], jobs: [...jobs], targetRole: 'DA', weeklyHours: 10 }));
  assert.ok(!JSON.stringify(g).includes('http'));
});
test('GPS: no listings means no nodes, not a made-up roadmap', () => assert.equal(buildGps({ have: ['SQL'], jobs: [], targetRole: 'X', weeklyHours: 5 }).nodes.length, 0));
test('Career multiverse: coverage, gaps and skills that unlock several tracks', () => {
  const t = compareTracks(['SQL', 'Python']);
  const da = t.find((x) => x.track === 'Data Analyst')!;
  assert.ok(da.have.includes('sql') && da.missing.includes('excel'));
  assert.ok(da.unlocks.includes('excel'), 'excel is missing in several tracks');
  assert.ok(t[0]!.coverage >= t[t.length - 1]!.coverage);
});

// ── Assisted form filling (decision layer; 13 controlled cases) ─
const who = { name: 'Asha Verma', email: 'asha@example.com', phone: '+91 90000 00000' };
const prof = profile({ gradYear: 2026, prefs: { workAuthorization: ['India'] } });
const base = (over: Partial<FillInput> = {}): FillInput => ({
  fields: TEST_FORM_FIELDS, who, profile: prof, resumeFile: 'resume-ab12cd34.pdf', coverLetter: null,
  screening: [{ question: 'Are you legally authorized to work in India?', answer: 'Yes' }, { question: 'Why do you want this role?', answer: 'I built SQL dashboards and want to do that full time.' }], ...over,
});
const get = (p: ReturnType<typeof planFill>, id: string) => p.actions.find((a) => a.fieldId === id);
test('form 1: complete package fills every required field and is ready for review (not submitted)', () => {
  const p = planFill(base());
  assert.equal(p.actions.length, TEST_FORM_FIELDS.length - 1); assert.equal(p.missing.length, 0);
  assert.ok(p.uncertain.some((u) => u.fieldId === 'github' && !u.required), 'optional GitHub left blank: the profile has none'); assert.equal(p.canReviewAndSubmit, true);
  assert.equal(get(p, 'gradyear')!.value, '2026'); assert.equal(get(p, 'email')!.value, 'asha@example.com'); assert.equal(get(p, 'resume')!.action, 'upload'); assert.equal(get(p, 'auth')!.action, 'select');
});
test('form 2: missing phone is reported, never invented, and blocks submission', () => {
  const p = planFill(base({ who: { ...who, phone: null } }));
  assert.ok(p.missing.some((m) => m.fieldId === 'phone' && m.required)); assert.equal(get(p, 'phone'), undefined); assert.equal(p.canReviewAndSubmit, false);
});
test('form 3: no approved resume file blocks the upload', () => { const p = planFill(base({ resumeFile: null })); assert.ok(p.missing.some((m) => m.fieldId === 'resume')); assert.equal(p.canReviewAndSubmit, false); });
test('form 4: CAPTCHA means hand-off to the human, never a bypass', () => {
  for (const page of [{ hasCaptcha: true }, { text: 'Please complete the reCAPTCHA' }]) { const p = planFill(base({ page })); assert.ok(p.handoff[0]!.includes('CAPTCHA')); assert.equal(p.canReviewAndSubmit, false); }
  const p = planFill(base({ fields: [...TEST_FORM_FIELDS, { id: 'c', selector: '#c', label: 'I am not a robot', type: 'checkbox', required: true }] })); assert.ok(p.handoff.length);
});
test('form 5: password fields are never filled', () => { const p = planFill(base({ fields: [{ id: 'pw', selector: '#pw', label: 'Create password', type: 'password', required: true }] })); assert.equal(p.actions.length, 0); assert.ok(p.handoff[0]!.includes('password')); });
test('form 6: sensitive personal questions are left for the human', () => {
  const fields: FieldDescriptor[] = ['Gender', 'Date of birth', 'Expected salary (CTC)', 'Disability status'].map((l, i) => ({ id: `s${i}`, selector: `#s${i}`, label: l, type: 'text', required: true }));
  const p = planFill(base({ fields })); assert.equal(p.actions.length, 0); assert.equal(p.missing.length, 4);
});
test('form 7: an answer that is not among the select options is flagged, not forced', () => {
  const p = planFill(base({ screening: [{ question: 'Are you legally authorized to work in India?', answer: 'Definitely' }] }));
  assert.equal(get(p, 'auth'), undefined); assert.ok(p.uncertain.some((u) => u.fieldId === 'auth'));
});
test('form 8: a reworded question still finds its approved answer', () => {
  const p = planFill(base({ fields: [{ id: 'q', selector: '#q', label: 'Tell us why you want this role', type: 'textarea', required: true }] }));
  assert.equal(get(p, 'q')?.source, 'DRAFT');
});
test('form 9: an unrelated required question is reported missing, not guessed', () => {
  const p = planFill(base({ fields: [{ id: 'q', selector: '#q', label: 'Describe your experience with Kubernetes clusters', type: 'textarea', required: true }] }));
  assert.equal(p.actions.length, 0); assert.equal(p.missing[0]!.required, true);
});
test('form 10: an optional unknown field is left blank, not treated as a blocker', () => {
  const p = planFill(base({ fields: [{ id: 'q', selector: '#q', label: 'Anything else we should know?', type: 'textarea', required: false }] }));
  assert.equal(p.actions.length, 0); assert.equal(p.canReviewAndSubmit, true);
});
test('form 11: cover letter text goes only into a cover-letter field', () => {
  const f: FieldDescriptor[] = [{ id: 'cl', selector: '#cl', label: 'Cover letter', type: 'textarea', required: false }];
  assert.equal(get(planFill(base({ fields: f, coverLetter: 'Dear team…' })), 'cl')!.value, 'Dear team…');
  assert.equal(get(planFill(base({ fields: f, coverLetter: null })), 'cl'), undefined);
  assert.ok(planFill(base({ fields: [{ id: 'cf', selector: '#cf', label: 'Cover letter (file)', type: 'file', required: false }] })).uncertain.length === 1);
});
test('form 12: the test form page is generated from the same field list the plan uses', () => {
  const html = testFormHtml();
  for (const f of TEST_FORM_FIELDS) assert.ok(html.includes(`id="${f.id}"`), f.id);
  assert.ok(html.includes('action="/api/apply/test-form/submit"') && !/<script/i.test(html));
});
test('form 13: facts the profile lacks are not made up (no graduation year, no GitHub)', () => {
  const p = planFill(base({ profile: profile({ noEducation: true }), fields: [...TEST_FORM_FIELDS, { id: 'gh', selector: '#gh', label: 'GitHub URL', type: 'url', required: true }] }));
  assert.equal(get(p, 'gradyear'), undefined); assert.ok(p.missing.some((m) => m.fieldId === 'gradyear')); assert.ok(p.missing.some((m) => m.fieldId === 'gh'));
});
test('similarity ignores filler words', () => { assert.ok(similarity('Why do you want this role', 'Tell us why you want this role') >= 0.8); assert.ok(similarity('Kubernetes clusters', 'Why this role') < 0.35); });
