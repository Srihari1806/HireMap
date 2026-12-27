import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { computeMarket, type MarketRow } from '../lib/market.js';
import { computeMetrics, type EventRow } from '../lib/analytics.js';

const NOW = new Date('2026-12-24T12:00:00Z');
const d = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 864e5);
const row = (o: Partial<MarketRow> = {}): MarketRow => ({ company: 'Acme', location: 'Bengaluru, India', employmentType: 'FULL_TIME', roleFamily: 'Software', workMode: null, requiredSkills: ['Python'], status: 'ACTIVE', source: 'GREENHOUSE', firstSeenAt: d(30), lastVerifiedAt: d(0), ...o });

describe('market intelligence', () => {
  test('empty dataset gives zeros and no invented figures', () => {
    const m = computeMarket([], NOW, 30);
    assert.equal(m.coverage.listings, 0); assert.deepEqual(m.skills, []); assert.equal(m.coverage.newestFirstSeen, null); assert.equal(m.coverage.lastVerified, null);
  });
  test('skill share uses only listings that state skills, and merges aliases', () => {
    const m = computeMarket([row({ requiredSkills: ['Node.js'] }), row({ requiredSkills: ['nodejs', 'SQL'] }), row({ requiredSkills: [] })], NOW, 30);
    assert.equal(m.skillsDenominator, 2);
    const node = m.skills.find((s) => /node/i.test(s.skill))!;
    assert.equal(node.listings, 2); assert.equal(node.sharePct, 100);
  });
  test('expired listings are counted as expired but excluded from active distributions', () => {
    const m = computeMarket([row(), row({ status: 'EXPIRED', company: 'Gone' })], NOW, 30);
    assert.equal(m.coverage.active, 1); assert.equal(m.coverage.expired, 1);
    assert.ok(!m.employers.some((e) => e.name === 'Gone'));
  });
  test('unknown fields are reported as unknown, not guessed', () => {
    const m = computeMarket([row({ roleFamily: null, location: null, employmentType: null })], NOW, 30);
    assert.equal(m.rolesUnclassified, 1); assert.equal(m.locationUnknown, 1); assert.equal(m.employment[0]!.name, 'UNKNOWN');
  });
  test('weekly flow counts new and recently expired only', () => {
    const m = computeMarket([row({ firstSeenAt: d(2) }), row({ firstSeenAt: d(20) }), row({ status: 'EXPIRED', lastVerifiedAt: d(3) }), row({ status: 'EXPIRED', lastVerifiedAt: d(20) })], NOW, 30);
    assert.equal(m.flow.newLast7Days, 1); assert.equal(m.flow.expiredLast7Days, 1);
  });
  test('always states what the data is', () => assert.match(computeMarket([row()], NOW, 30).coverage.note, /not a sample of the whole job market/));
});

const U = new Date('2026-12-20T09:00:00Z');
const ev = (name: string, at: string, props: EventRow['props'] = {}): EventRow => ({ name, at: new Date(at), props });

describe('analytics metrics', () => {
  test('no events gives nulls, not zeros', () => {
    const m = computeMetrics(U, []);
    assert.equal(m.timeToFirstEligibleJobMin, null); assert.equal(m.timeToFirstPackageMin, null); assert.equal(m.workflow.successRate, null); assert.equal(m.corrections.correctionRatePct, null); assert.equal(m.activated, false);
  });
  test('time to first package and activation', () => {
    const m = computeMetrics(U, [ev('eligible_job_discovered', '2026-12-20T09:30:00Z'), ev('application_prepared', '2026-12-20T11:00:00Z', { jobId: 'j1' })]);
    assert.equal(m.timeToFirstEligibleJobMin, 30); assert.equal(m.timeToFirstPackageMin, 120); assert.equal(m.activated, true);
  });
  test('preparation time pairs version creation with approval per job', () => {
    const m = computeMetrics(U, [ev('resume_version_created', '2026-12-21T10:00:00Z', { jobId: 'a' }), ev('resume_version_created', '2026-12-21T10:05:00Z', { jobId: 'b' }), ev('application_approved', '2026-12-21T10:20:00Z', { jobId: 'a' }), ev('application_approved', '2026-12-21T10:45:00Z', { jobId: 'b' }), ev('application_approved', '2026-12-21T11:00:00Z', { jobId: 'zzz' })]);
    assert.equal(m.prepToApprovalSamples, 2); assert.equal(m.prepToApprovalMedianMin, 30); // a took 20 min, b took 40; the unpaired approval is ignored
  });
  test('correction rate counts edited and rejected among decided', () => {
    const m = computeMetrics(U, ['APPROVED', 'APPROVED', 'EDITED', 'REJECTED'].map((s, i) => ev('change_decided', `2026-12-21T10:0${i}:00Z`, { status: s })));
    assert.equal(m.corrections.correctionRatePct, 50);
  });
  test('workflow success rate and repeat usage', () => {
    const m = computeMetrics(U, [ev('agent_run_succeeded', '2026-12-21T01:00:00Z'), ev('agent_run_succeeded', '2026-12-22T01:00:00Z'), ev('agent_run_failed', '2026-12-22T02:00:00Z')]);
    assert.equal(m.workflow.successRate, 67); assert.equal(m.repeatUser, true);
  });
});
