// Run: npm run build && node --test --test-isolation=none dist/services/autopilot.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.ENCRYPTION_KEY = 'test-encryption-key-123456';
const { encrypt, decrypt } = await import('./crypto.js');
const { parseJson, monthStart } = await import('./llm.js');
const { skillMatch } = await import('./intelligenceService.js');
const { TEMPLATES, graphSchema } = await import('./autopilot.js');

test('api keys round-trip and ciphertext is not plaintext', () => {
  const c = encrypt('sk-secret-abcd');
  assert.ok(!c.includes('sk-secret'));
  assert.notEqual(encrypt('sk-secret-abcd'), c); // random IV
  assert.equal(decrypt(c), 'sk-secret-abcd');
  const [iv, tag, data] = c.split('.');
  assert.throws(() => decrypt([iv, tag, Buffer.from('tampered').toString('base64')].join('.')));
  assert.ok(data);
});

test('structured output parsing strips code fences and rejects junk', () => {
  assert.deepEqual(parseJson('```json\n{"score": 80}\n```'), { score: 80 });
  assert.throws(() => parseJson('Sure! here is the score: 80'));
});

test('monthStart is the first of the month (UTC)', () => {
  assert.equal(monthStart(new Date('2026-11-29T10:00:00Z')).toISOString(), '2026-11-01T00:00:00.000Z');
});

test('skill match is deterministic and case-insensitive', () => {
  const m = skillMatch(['React', 'node.js'], ['react', 'Node.js', 'SQL']);
  assert.equal(Math.round(m.coverage), 67);
  assert.deepEqual(m.missing, ['SQL']); // original casing is kept
  assert.equal(skillMatch([], []).coverage, 100);
});

test('every template is a valid graph with a trigger and an approval gate before tracking', () => {
  for (const [key, t] of Object.entries(TEMPLATES)) {
    const g = graphSchema.parse(t.graph);
    const types = g.nodes.map((n) => n.type);
    assert.ok(types.includes('trigger'), key);
    assert.ok(types.indexOf('approval') < types.indexOf('track'), `${key}: approval must precede track`);
    for (const e of g.edges) assert.ok(g.nodes.some((n) => n.id === e.target), `${key}: dangling edge ${e.id}`);
  }
});
