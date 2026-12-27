import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectResumeFile } from './fileSignature.js';
import { scoreResume, containsKeyword } from './ats.js';
import { buildWeeks, applyTask, rankSkillsByDemand } from './roadmapBuilder.js';
import { statusSchema } from './applicationStatus.js';

const RESUME = `Jane Doe jane@example.com github.com/jane
Education B.Tech Computer Science, CGPA 8.5
Experience Intern: built REST APIs with Node.js and PostgreSQL
Projects Dashboard in React and TypeScript
Skills Node.js, React, TypeScript, SQL, C++ ${'x '.repeat(200)}`;

test('file signature: real PDF accepted, renamed text/exe rejected', () => {
  assert.equal(detectResumeFile(Buffer.from('%PDF-1.7\n...'))?.kind, 'pdf');
  assert.equal(detectResumeFile(Buffer.from('MZ\x90\x00 this is an exe renamed to .pdf')), null);
  assert.equal(detectResumeFile(Buffer.from('<html><script>alert(1)</script></html>')), null);
  assert.equal(detectResumeFile(Buffer.from('PK\x03\x04 plain zip without word parts')), null);
  const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('[Content_Types].xml word/document.xml')]);
  assert.equal(detectResumeFile(docx)?.kind, 'docx');
});

test('ats: deterministic and different jobs give different results', () => {
  const a = scoreResume({ resumeText: RESUME, requiredKeywords: ['React', 'TypeScript', 'Node.js'] });
  const a2 = scoreResume({ resumeText: RESUME, requiredKeywords: ['React', 'TypeScript', 'Node.js'] });
  const b = scoreResume({ resumeText: RESUME, requiredKeywords: ['Kubernetes', 'Go', 'Terraform'] });
  assert.deepEqual(a, a2);
  assert.ok(a.overall! > b.overall!);
  assert.deepEqual(b.requiredMissing, ['Kubernetes', 'Go', 'Terraform']);
});

test('ats: keyword boundaries (no substring false positives, symbols handled)', () => {
  assert.equal(containsKeyword('experienced in javascript', 'java'), false);
  assert.equal(containsKeyword('uses c++ daily', 'c++'), true);
  assert.equal(containsKeyword('built with node.js.', 'node.js'), true);
  assert.equal(containsKeyword('i know go.', 'go'), true);
});

test('ats: no job keywords => structure only, no fabricated overall score', () => {
  const r = scoreResume({ resumeText: RESUME });
  assert.equal(r.basis, 'structure-only');
  assert.equal(r.overall, null);
});

test('ats: preferred-only and required-only both score without NaN', () => {
  assert.ok(Number.isFinite(scoreResume({ resumeText: RESUME, requiredKeywords: ['React'] }).overall!));
  assert.ok(Number.isFinite(scoreResume({ resumeText: RESUME, preferredKeywords: ['React'] }).overall!));
});

test('roadmap: built only from supplied gaps; progress persists via applyTask', () => {
  const demand = rankSkillsByDemand([['Docker', 'Go'], ['docker'], ['Go', 'Rust']]);
  assert.deepEqual(demand.map((d) => d.skill), ['docker', 'go', 'rust']);
  const weeks = buildWeeks(['docker', 'go', 'rust'], 2, 'Backend');
  assert.equal(weeks.length, 2);
  assert.equal(weeks.flatMap((w) => w.tasks).length, 6);
  const t = weeks[0]!.tasks[0]!;
  const r = applyTask(weeks, 'week-1', t.id, true);
  assert.equal(r.found, true);
  assert.equal(r.progress, Math.round((1 / 6) * 100));
  assert.equal(applyTask(weeks, 'week-1', 'nope', true).found, false);
});

test('application status: unknown values rejected', () => {
  assert.equal(statusSchema.safeParse('APPLIED').success, true);
  assert.equal(statusSchema.safeParse('HIRED_LOL').success, false);
});
