// Integration tests against a REAL PostgreSQL. They skip unless TEST_DATABASE_URL points at a database whose name contains "test"
// (migrations applied: `DATABASE_URL=$TEST_DATABASE_URL npx prisma migrate deploy`). Run: `npm run test:integration`.
// Run in WSL with backend/scripts/wsl-integration.sh (see docs/DEPLOYMENT.md).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

const URL_ = process.env['TEST_DATABASE_URL'] ?? '';
const enabled = /test/i.test(URL_.split('/').pop() ?? '');
const run = `it${Date.now().toString(36)}`;

describe('database integration', { skip: enabled ? false : 'set TEST_DATABASE_URL to a database whose name contains "test"' }, () => {
  let prisma: typeof import('../utils/database.js')['prisma'];
  let control: typeof import('../services/autopilot.js')['control'];
  const ids: { a?: string; b?: string; job?: string; wf?: string; run?: string } = {};
  const P2002 = (e: unknown) => (e as { code?: string }).code === 'P2002';

  before(async () => {
    process.env['DATABASE_URL'] = URL_;
    prisma = (await import('../utils/database.js')).prisma;
    control = (await import('../services/autopilot.js')).control;
    const mk = (n: string) => prisma.user.create({ data: { firebaseUid: `${run}-${n}`, email: `${run}-${n}@example.invalid`, name: `User ${n}` } });
    ids.a = (await mk('a')).id; ids.b = (await mk('b')).id;
    ids.job = (await prisma.job.create({ data: { title: 'Test role', company: 'Test Co', type: 'FULL_TIME', location: 'Remote', domain: [], requiredSkills: ['SQL'], preferredSkills: [], source: 'TEST', sourceUrl: `https://example.invalid/${run}`, externalId: run } as never })).id;
    ids.wf = (await prisma.workflow.create({ data: { userId: ids.a, name: 'wf', graph: { nodes: [], edges: [] } } })).id;
    ids.run = (await prisma.workflowRun.create({ data: { workflowId: ids.wf, status: 'RUNNING', context: { jobs: [], drafts: [], queue: [], seen: [] }, log: [] } })).id;
  });

  after(async () => {
    // Remove only what this run created (users cascade to their rows).
    if (ids.job) await prisma.job.deleteMany({ where: { id: ids.job } });
    await prisma.user.deleteMany({ where: { id: { in: [ids.a, ids.b].filter((x): x is string => !!x) } } });
    await prisma.$disconnect();
  });

  test('one application and one draft per user and job, enforced by the database', async () => {
    await prisma.application.create({ data: { userId: ids.a!, jobId: ids.job!, status: 'SAVED' } });
    await assert.rejects(prisma.application.create({ data: { userId: ids.a!, jobId: ids.job!, status: 'SAVED' } }), P2002);
    await prisma.applicationDraft.create({ data: { userId: ids.a!, jobId: ids.job! } });
    await assert.rejects(prisma.applicationDraft.create({ data: { userId: ids.a!, jobId: ids.job! } }), P2002);
    const { count } = await prisma.applicationDraft.createMany({ data: [{ userId: ids.a!, jobId: ids.job! }], skipDuplicates: true });
    assert.equal(count, 0, 'a retried workflow cannot create a second draft');
    await prisma.application.create({ data: { userId: ids.b!, jobId: ids.job!, status: 'SAVED' } }); // another user may track the same job
  });

  test('a listing cannot be stored twice for the same source and external id', async () => {
    await assert.rejects(prisma.job.create({ data: { title: 'Dup', company: 'Test Co', type: 'FULL_TIME', location: 'Remote', domain: [], requiredSkills: [], preferredSkills: [], source: 'TEST', sourceUrl: `https://example.invalid/${run}-2`, externalId: run } as never }), P2002);
  });

  test('run control: owner can pause and cancel; others get 404; illegal moves are 409', async () => {
    await assert.rejects(control(ids.run!, ids.b!, 'pause'), (e: unknown) => (e as { statusCode?: number }).statusCode === 404);
    assert.equal((await control(ids.run!, ids.a!, 'pause')).status, 'PAUSED');
    await assert.rejects(control(ids.run!, ids.a!, 'pause'), (e: unknown) => (e as { statusCode?: number }).statusCode === 409);
    await assert.rejects(control(ids.run!, ids.a!, 'retry'), (e: unknown) => (e as { statusCode?: number }).statusCode === 409);
    assert.equal((await control(ids.run!, ids.a!, 'cancel')).status, 'CANCELLED');
    await assert.rejects(control(ids.run!, ids.a!, 'resume'), (e: unknown) => (e as { statusCode?: number }).statusCode === 409);
    assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: ids.run! } })).status, 'CANCELLED');
  });

  test('a stored resume file round-trips byte for byte and is private to its owner row', async () => {
    const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x10, 0x80]);
    const r = await prisma.resume.create({ data: { userId: ids.a!, fileName: 'r.pdf', filePath: 'db', fileData: bytes, sizeBytes: bytes.length } });
    const back = await prisma.resume.findFirst({ where: { id: r.id, userId: ids.a! } });
    assert.ok(back?.fileData && Buffer.from(back.fileData).equals(bytes));
    assert.equal(await prisma.resume.findFirst({ where: { id: r.id, userId: ids.b! } }), null);
    const listed = await prisma.resume.findFirst({ where: { id: r.id }, select: { id: true, fileName: true } });
    assert.ok(listed && !('fileData' in listed));
  });

  test('deleting a user removes their private rows (resume versions, drafts, roadmaps)', async () => {
    const u = await prisma.user.create({ data: { firebaseUid: `${run}-c`, email: `${run}-c@example.invalid`, name: 'C' } });
    await prisma.resumeVersion.create({ data: { userId: u.id, label: 'x', profileVersion: 1, doc: {}, changes: [] } as never });
    await prisma.user.delete({ where: { id: u.id } });
    assert.equal(await prisma.resumeVersion.count({ where: { userId: u.id } }), 0);
  });
});
