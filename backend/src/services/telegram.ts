import crypto from 'crypto';
import { z } from 'zod';
import { prisma } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../middleware/errorHandler.js';
import { buildBrief, getInsights } from './agent.js';
import {
  analyzeJobTool, getApplicationHistoryTool, getProfileTool, prepareInterviewTool, tailorApplicationTool, updateApplicationTool,
} from './careerTools.js';

// Telegram is one more front door to the same career tools the MCP server uses. Nothing here contacts an employer:
// every reply is a draft or a record, and any status change that claims an external event needs a button tap.
// Plain text only (no parse_mode), so text from a job posting can never be interpreted as markup.

export interface Button { text: string; data: string }
export interface Sender { send(chatId: string, text: string, buttons?: Button[][]): Promise<void> }

const Update = z.object({
  update_id: z.number().optional(),
  message: z.object({ chat: z.object({ id: z.number(), type: z.string() }), text: z.string().max(60_000).optional() }).optional(),
  callback_query: z.object({ id: z.string(), data: z.string().max(64).optional(), message: z.object({ chat: z.object({ id: z.number(), type: z.string() }) }).optional() }).optional(),
});

const MAX = 3900; // Telegram's limit is 4096
const clip = (s: string) => (s.length > MAX ? `${s.slice(0, MAX - 20)}\n...(shortened)` : s);
const UUID = /^[0-9a-f-]{36}$/i;
const URL_RE = /https?:\/\/[^\s]+/i;

export const hashCode = (code: string) => crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

/** One-time code, shown once on the website. 8 characters from an alphabet without look-alikes; valid 10 minutes. */
export async function createLinkCode(userId: string) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
  await prisma.telegramLinkCode.deleteMany({ where: { userId } });
  await prisma.telegramLinkCode.create({ data: { userId, codeHash: hashCode(code), expiresAt: new Date(Date.now() + 10 * 60_000) } });
  const bot = process.env['TELEGRAM_BOT_USERNAME']?.replace(/^@/, '');
  return { code, expiresInMinutes: 10, deepLink: bot ? `https://t.me/${bot}?start=${code}` : null };
}

export async function unlinkTelegram(userId: string) {
  await prisma.user.update({ where: { id: userId }, data: { telegramChatId: null } });
}

async function redeem(chatId: string, code: string): Promise<boolean> {
  const row = await prisma.telegramLinkCode.findUnique({ where: { codeHash: hashCode(code) } });
  if (!row || row.expiresAt < new Date()) return false;
  await prisma.$transaction([
    prisma.user.updateMany({ where: { telegramChatId: chatId, id: { not: row.userId } }, data: { telegramChatId: null } }),
    prisma.user.update({ where: { id: row.userId }, data: { telegramChatId: chatId } }),
    prisma.telegramLinkCode.delete({ where: { id: row.id } }),
  ]);
  return true;
}

const HELP = [
  'HireMap commands',
  '/profile  your professional profile',
  '/analyze <job text or link>  eligibility, evidence, gaps',
  '/jobs  best matches right now',
  '/resume  resume advice for your last analysed job',
  '/apply  application draft for review (nothing is sent)',
  '/track  your applications, or /track 2 INTERVIEW',
  '/interview  interview preparation',
  '/brief  your career summary',
  '/stats  application outcomes',
  'You can also paste a job description or link.',
].join('\n');

const ONBOARD = 'Welcome to HireMap. To connect this chat, open HireMap settings, choose Connect Telegram, and send the code it shows as /start CODE.\n\n' + HELP;

const lastJob = async (userId: string) => prisma.job.findFirst({ where: { createdById: userId, source: 'MANUAL' }, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, company: true } });
const jobButtons = (jobId: string): Button[][] => [[{ text: 'Prepare resume', data: `r:${jobId}` }, { text: 'Generate answers', data: `a:${jobId}` }], [{ text: 'Track application', data: `t:${jobId}` }, { text: 'Prepare interview', data: `i:${jobId}` }]];
const list = (xs: string[], none: string) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : none);

type Analysis = Awaited<ReturnType<typeof analyzeJobTool>>;
function fmtAnalysis(a: Analysis): string {
  const e = a.eligibility;
  return clip([
    `${a.title} at ${a.company}`,
    e.blocked ? `Eligibility: NOT MET - ${e.blockers.join('; ')}` : 'Eligibility: no mandatory rule failed (unverified items are listed below)',
    `Role fit: ${a.fit.score ?? 'not enough information'}${a.fit.category ? ` (${a.fit.category.replace(/_/g, ' ').toLowerCase()})` : ''}. An estimate from the posting text, not a chance of being shortlisted.`,
    '', 'Strongest evidence:', list(a.relevantEvidence.slice(0, 4).map((r) => `${r.requirement}: ${r.evidence[0]?.text ?? ''}`), '- none found'),
    '', 'Gaps:', list(a.missingQualifications.slice(0, 4).map((m) => `${m.requirement}: ${m.action}`), '- none'),
    '', 'Next:', list([a.strategy.highlightProjects[0] ? `Lead with ${a.strategy.highlightProjects[0].name}` : null, ...a.strategy.interviewTopics.slice(0, 2).map((t) => `Revise ${t}`)].filter((x): x is string => !!x), '- add projects to your profile'),
  ].join('\n'));
}

async function run(userId: string, chatId: string, text: string, out: Sender): Promise<void> {
  const [rawCmd = '', ...rest] = text.trim().split(/\s+/);
  const arg = text.trim().slice(rawCmd.length).trim();
  let cmd = rawCmd.toLowerCase().replace(/@\w+$/, '');
  if (!cmd.startsWith('/')) {                                     // natural language
    const t = text.toLowerCase();
    if (URL_RE.test(text) || text.length >= 200) { await analyze(userId, chatId, text.trim(), out); return; }
    cmd = /\b(profile|about me)\b/.test(t) ? '/profile' : /\b(brief|summary|today)\b/.test(t) ? '/brief' : /\b(stats|outcomes|conversion)\b/.test(t) ? '/stats'
      : /\b(track|applications?|status)\b/.test(t) ? '/track' : /\binterview\b/.test(t) ? '/interview' : /\b(jobs?|openings?|matches)\b/.test(t) ? '/jobs'
      : /\b(resume|cv)\b/.test(t) ? '/resume' : /\b(apply|answers?|cover)\b/.test(t) ? '/apply' : '/help';
  }
  switch (cmd) {
    case '/profile': {
      const p = await getProfileTool(userId);
      const v = (xs: { name?: string; verification: string }[]) => xs.filter((x) => x.verification === 'verified').length;
      await out.send(chatId, clip([`Profile (${p.confirmedByUser ? 'confirmed by you' : 'not yet confirmed'})`,
        `Skills: ${p.skills.map((s) => `${s.name} [${s.verification}]`).join(', ') || 'none'}`, `Projects: ${p.projects.map((x) => x.name).join(', ') || 'none'} (${v(p.projects)} verified from code)`,
        `Education: ${p.education.map((e) => [e.degree, e.institution].filter(Boolean).join(', ')).join('; ') || 'none'}`,
        p.missing.length ? `Missing: ${p.missing.join(', ')}` : 'Nothing required is missing', 'Verified = read from code or confirmed with evidence. Self-reported = your word. Inferred items are never used for matching.'].join('\n')));
      return;
    }
    case '/analyze': { if (!arg) { await out.send(chatId, 'Send /analyze followed by the job description or a public job link.'); return; } await analyze(userId, chatId, arg, out); return; }
    case '/jobs': {
      const b = await buildBrief(userId);
      await out.send(chatId, b.empty ? 'No relevant openings to show yet. Add skills and projects to your profile, or analyse a posting.' : clip(b.text));
      return;
    }
    case '/resume': case '/apply': case '/interview': {
      const j = await lastJob(userId);
      if (!j) { await out.send(chatId, 'Analyse a job first (paste it or use /analyze), then I can prepare this for it.'); return; }
      await prepare(userId, chatId, cmd === '/resume' ? 'r' : cmd === '/apply' ? 'a' : 'i', j.id, out);
      return;
    }
    case '/track': {
      const h = await getApplicationHistoryTool(userId, { limit: 10 });
      const [n, status] = [Number(rest[0]), rest[1]?.toUpperCase()];
      if (Number.isInteger(n) && status) {
        const a = h.applications[n - 1];
        if (!a) { await out.send(chatId, `No application number ${n}. Send /track to see the list.`); return; }
        const r = await updateApplicationTool(userId, { applicationId: a.id, status });
        if ('needsConfirmation' in r && r.needsConfirmation) await out.send(chatId, `Mark "${a.title}" at ${a.company} as ${status}? This only updates your HireMap record; nothing is sent to the employer.`, [[{ text: `Yes, ${status}`, data: `c:${a.id}:${status}` }, { text: 'Cancel', data: 'x' }]]);
        else await out.send(chatId, `Updated: ${a.title} is now ${status}.`);
        return;
      }
      await out.send(chatId, h.applications.length ? clip(h.applications.map((a, i) => `${i + 1}. ${a.title} at ${a.company}: ${a.status}`).join('\n') + '\n\nChange one with /track 2 INTERVIEW') : 'No applications recorded yet. Analyse a job and tap Track application.');
      return;
    }
    case '/brief': { const b = await buildBrief(userId); await out.send(chatId, b.empty ? 'Nothing needs attention today.' : clip(b.text)); return; }
    case '/stats': {
      const s = await getInsights(userId);
      await out.send(chatId, clip([`Submitted ${s.totals.submitted}, progressed ${s.totals.positive}, rejected ${s.totals.rejected}, offers ${s.totals.offers}.`, ...s.notes, ...s.suggestions].join('\n')));
      return;
    }
    default: await out.send(chatId, HELP);
  }
}

async function analyze(userId: string, chatId: string, input: string, out: Sender) {
  const url = input.match(URL_RE)?.[0];
  const a = await analyzeJobTool(userId, url && input.length < 400 ? { url } : { text: input });
  await out.send(chatId, fmtAnalysis(a), jobButtons(a.jobId));
}

async function prepare(userId: string, chatId: string, kind: 'r' | 'a' | 'i' | 't', jobId: string, out: Sender) {
  if (kind === 't') {
    const r = await updateApplicationTool(userId, { jobId, status: 'SAVED' });
    await out.send(chatId, r['applied'] ? 'Saved to your applications. Update it later with /track.' : 'Could not save it.');
    return;
  }
  if (kind === 'i') {
    const r = await prepareInterviewTool(userId, { jobId });
    await out.send(chatId, clip([`Interview preparation: ${r.role} at ${r.company}`, ...r.questions.slice(0, 6).map((q, i) => `${i + 1}. ${q.question}${q.yourEvidence ? `\n   Your evidence: ${q.yourEvidence}` : ''}`), '', r.note].join('\n')));
    return;
  }
  const r = await tailorApplicationTool(userId, { jobId, parts: kind === 'r' ? ['resume'] : ['resume', 'outreach'] }) as Record<string, any>;
  const res = r['resume'];
  const lines = [`Draft for ${r['title']} at ${r['company']} (nothing is sent)`, 'Highlight: ' + (res.projectsToHighlight.map((p: { name: string }) => p.name).join(', ') || 'no matching project yet'),
    'Emphasise skills: ' + (res.skillsToEmphasise.join(', ') || 'none'), 'Do not claim: ' + (res.doNotClaim.join(', ') || 'nothing flagged')];
  if (r['outreach']) lines.push('', 'Outreach draft (edit before sending it yourself):', r['outreach'].draft);
  await out.send(chatId, clip(lines.join('\n')));
}

async function callback(userId: string, chatId: string, data: string, out: Sender) {
  const [k, id, status] = data.split(':');
  if (k === 'x') { await out.send(chatId, 'Cancelled. Nothing changed.'); return; }
  if (!id || !UUID.test(id)) return;
  if (k === 'c' && status) {
    await updateApplicationTool(userId, { applicationId: id, status, confirm: true });   // the tap is the confirmation
    await out.send(chatId, `Recorded ${status} in HireMap. Nothing was sent to the employer.`);
  } else if (k === 'r' || k === 'a' || k === 'i' || k === 't') await prepare(userId, chatId, k, id, out);
}

const recent: string[] = [];   // shortcut: in-memory, per process. Telegram retries a failed delivery; upgrade to a table if you run several instances.
export async function handleUpdate(raw: unknown, out: Sender): Promise<void> {
  const parsed = Update.safeParse(raw);
  if (!parsed.success) return;
  const u = parsed.data;
  if (u.update_id != null) { const k = String(u.update_id); if (recent.includes(k)) return; recent.push(k); if (recent.length > 500) recent.shift(); }
  const chat = u.message?.chat ?? u.callback_query?.message?.chat;
  if (!chat || chat.type !== 'private') return;
  const chatId = String(chat.id);
  try {
    const text = u.message?.text?.trim();
    if (text && /^\/start(@\w+)?(\s|$)/i.test(text)) {
      const code = text.split(/\s+/)[1];
      if (code) { await out.send(chatId, (await redeem(chatId, code)) ? 'Connected. ' + HELP : 'That code is invalid or expired. Create a new one in HireMap settings.'); return; }
      const linked = await prisma.user.findFirst({ where: { telegramChatId: chatId }, select: { id: true } });
      await out.send(chatId, linked ? HELP : ONBOARD);
      return;
    }
    const user = await prisma.user.findFirst({ where: { telegramChatId: chatId }, select: { id: true } });
    if (!user) { await out.send(chatId, 'This chat is not linked to a HireMap account. Open HireMap settings, choose Connect Telegram, and send /start CODE.'); return; }
    if (u.callback_query?.data) await callback(user.id, chatId, u.callback_query.data, out);
    else if (text) await run(user.id, chatId, text, out);
  } catch (e) {
    const msg = e instanceof AppError ? e.message : 'Something went wrong. Please try again.';
    if (!(e instanceof AppError)) logger.error('telegram handler failed', { error: (e as Error).message });
    await out.send(chatId, msg).catch(() => undefined);
  }
}

/** Real sender. Needs TELEGRAM_BOT_TOKEN from @BotFather; without it nothing can be sent and the route says so. */
export const telegramSender: Sender = {
  async send(chatId, text, buttons) {
    const token = process.env['TELEGRAM_BOT_TOKEN'];
    if (!token) throw new AppError('Telegram is not configured', 503);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true, ...(buttons ? { reply_markup: { inline_keyboard: buttons.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data }))) } } : {}) }),
    });
    if (!res.ok) throw new Error(`Telegram sendMessage failed (${res.status})`);
  },
};
