// End-to-end smoke test over real HTTP: starts the compiled server against the throwaway test database, creates two users,
// and exercises the career-agent routes, ownership, auth and the secret-protected routes. Run inside WSL after a build.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client'); const jwt = require('jsonwebtoken');
const PORT = 5055, BASE = `http://127.0.0.1:${PORT}`, SECRET = 'smoke-test-secret-smoke-test-secret-1234';
const env = { ...process.env, PORT: String(PORT), JWT_SECRET: SECRET, ENCRYPTION_KEY: 'smoke-encryption-key-smoke-encryption-key', CRON_SECRET: 'smoke-cron-secret-smoke-cron-secret-12', ENABLE_CRON: 'false', ENABLE_INGESTION: 'false', NODE_ENV: 'development', FRONTEND_URL: 'http://localhost:5173' };
delete env.N8N_WEBHOOK_BASE;
const server = spawn('node', ['dist/index.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d));
const prisma = new PrismaClient();
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + extra}`); };
const call = async (method, path, token, body, headers = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* not json */ }
  return { s: r.status, j };
};
const mk = async (n) => { const u = await prisma.user.create({ data: { firebaseUid: `smoke-${n}-${Date.now()}`, email: `smoke-${n}-${Date.now()}@example.test`, name: n } }); return { id: u.id, t: jwt.sign({ userId: u.id }, SECRET, { expiresIn: '1h' }) }; };
const JD = `Junior Data Analyst at Acme Analytics. Location: Bengaluru, hybrid.\n\nRequired skills\n- SQL\n- Python\n- Tableau\n\nPreferred\n- Statistics\n\nEligibility\n- 2025 or 2026 graduates, B.Tech or equivalent\n\nResponsibilities\n- Build dashboards for the sales team\n- Analyse weekly funnel data\n\nApply by 30/06/2027.`;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/agent/status')).status) break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const a = await mk('a'), b = await mk('b');
  check('unauthenticated request is rejected', (await call('GET', '/api/agent/status')).s === 401);
  const st = await call('GET', '/api/agent/status', a.t); check('status reports direct mode without n8n', st.s === 200 && st.j?.mode === 'direct', JSON.stringify(st));
  check('brief-batch is hidden without the shared secret (404)', (await call('POST', '/api/agent/n8n/brief-batch')).s === 404);
  const noProfile = await call('POST', '/api/agent/workflows/opportunity-analysis', a.t, { text: JD, ai: false });
  check('analysis without a profile gives a friendly 409, not a crash', noProfile.s === 409, JSON.stringify(noProfile));
  const bad = await call('POST', '/api/agent/workflows/opportunity-analysis', a.t, {}); check('missing input gives 400', bad.s === 400, JSON.stringify(bad));
  const ssrf = await call('POST', '/api/agent/jobs/import', a.t, { url: 'https://169.254.169.254/latest/meta-data' }); check('URL import refuses internal addresses', ssrf.s >= 400 && ssrf.s < 500, JSON.stringify(ssrf));
  const profile = { education: [{ institution: 'Test Univ', degree: 'B.Tech', field: 'CS', graduationYear: 2026, cgpa: 8.1, source: 'RESUME', evidence: null }], experience: [], projects: [{ name: 'Cricket Analytics', description: 'Win probability model using Python, Pandas and SQL with a Tableau dashboard; 12% better calibration', skills: ['Python', 'SQL', 'Tableau'], link: null, source: 'RESUME', evidence: null }], skills: [{ name: 'Python', source: 'RESUME', evidence: null }, { name: 'SQL', source: 'RESUME', evidence: null }], certifications: [], achievements: [], links: { github: null, linkedin: null, portfolio: null }, preferences: { targetRoles: ['Data Analyst'] } };
  const put = await call('PUT', '/api/candidate', a.t, { profile, confirm: true }); check('profile saved and confirmed', put.s === 200, JSON.stringify(put));
  const an = await call('POST', '/api/agent/workflows/opportunity-analysis', a.t, { text: JD, ai: false });
  check('pasted job is imported and analysed', an.s === 200 && an.j?.result?.fit, JSON.stringify(an).slice(0, 300));
  const r = an.j?.result;
  if (r) {
    check('required skills extracted', ['SQL', 'Python', 'Tableau'].every((s) => r.extraction.requiredSkills.includes(s)), JSON.stringify(r.extraction.requiredSkills));
    check('deadline extracted', !!r.extraction.deadline, String(r.extraction.deadline));
    check('score present and 0-100', typeof r.fit.score === 'number' && r.fit.score >= 0 && r.fit.score <= 100, String(r.fit.score));
    check('missing skill (Tableau is in project; Statistics preferred missing) is reported honestly', r.evidence.some((x) => x.requirement === 'Statistics' && x.strength === 'NONE'), JSON.stringify(r.evidence.map((x) => [x.requirement, x.strength])));
    check('AI step not used and says so', r.ai.used === false);
    const other = await call('GET', `/api/agent/jobs/${r.job.id}/analysis?ai=false`, b.t);
    check("another user's pasted job is not visible (404)", other.s === 404, JSON.stringify(other).slice(0, 200));
    const same = await call('GET', `/api/agent/jobs/${r.job.id}/analysis?ai=false`, a.t); check('owner can re-open the analysis', same.s === 200);
    const o = await call('POST', '/api/agent/workflows/feedback', a.t, { jobId: r.job.id, status: 'SHORTLISTED', reason: undefined });
    check('outcome recorded and insights returned', o.s === 200 && o.j?.result?.insights, JSON.stringify(o).slice(0, 300));
    check('one outcome: insights report it as insufficient data, no pattern claimed', o.j?.result?.insights?.sufficient === false && o.j.result.insights.resolved === 1, JSON.stringify(o.j?.result?.insights).slice(0, 200));
  }
  const bs = await call('PUT', '/api/agent/brief/settings', a.t, { enabled: true, channel: 'TELEGRAM', telegramChatId: 'abc' }); check('bad Telegram chat id rejected', bs.s === 400, JSON.stringify(bs));
  const bs2 = await call('PUT', '/api/agent/brief/settings', a.t, { enabled: true, channel: 'TELEGRAM', telegramChatId: '123456789' }); check('brief settings saved', bs2.s === 200, JSON.stringify(bs2));
  const br = await call('GET', '/api/agent/brief', a.t); check('brief builds', br.s === 200, JSON.stringify(br));
  const batch = await call('POST', '/api/agent/n8n/brief-batch', null, undefined, { 'x-hiremap-secret': 'wrong-secret-wrong-secret-wrong' }); check('brief-batch with wrong secret is 404', batch.s === 404);
  const cron = await call('POST', '/api/cron/tick', null, undefined, { 'x-cron-secret': 'wrong-secret-wrong-secret-wrong' }); check('cron tick with wrong secret is refused', cron.s === 404, String(cron.s));
  const cron2 = await call('POST', '/api/cron/tick', null, undefined, { 'x-cron-secret': env.CRON_SECRET }); check('cron tick with the secret runs', cron2.s === 200, JSON.stringify(cron2));
  const health = await fetch(BASE + '/health').catch(() => null); check('health endpoint answers', !!health && health.status < 500, String(health?.status));
} catch (e) { fail++; console.log('FAIL  smoke script error', e); }
finally { server.kill(); await prisma.$disconnect(); }
console.log(`\nsmoke: ${pass} passed, ${fail} failed`);
if (fail) console.log('--- server log tail ---\n' + log.split('\n').slice(-25).join('\n'));
process.exit(fail ? 1 : 0);
