import { z } from 'zod';
import { prisma } from '../utils/database.js';
import { AppError } from '../middleware/errorHandler.js';
import { missingFields, verificationOf, type EvidenceRef, type Source } from '../lib/candidate.js';
import { answerFromProfile } from '../lib/screening.js';
import { statusSchema } from '../lib/applicationStatus.js';
import { analyzeJob, importJob, loadProfile, recordOutcome, OUTCOME_STATUSES } from './agent.js';
import { getProjectEvidence } from './projectEvidence.js';

// The career tools. MCP, Telegram and n8n all call these same functions, so behaviour is defined once.
// Every function takes the user id first and only ever reads or writes that user's rows. None of them contacts an employer,
// sends a message or submits anything: outputs are drafts and records.

const need = async (userId: string) => {
  const { row, profile } = await loadProfile(userId);
  if (!profile) throw new AppError('No professional profile yet. Upload a resume or add your details first.', 409);
  return { row, profile };
};
const tag = <T extends { source: Source; evidenceRefs?: EvidenceRef[] | undefined }>(items: T[]) => items.map((i) => ({ ...i, verification: verificationOf(i) }));

// ── get_profile ───────────────────────────────────────────────
export async function getProfileTool(userId: string) {
  const { row, profile } = await need(userId);
  return {
    confirmedByUser: !!row?.confirmedAt,
    education: tag(profile.education), experience: tag(profile.experience), projects: tag(profile.projects), skills: tag(profile.skills),
    certifications: tag(profile.certifications), achievements: tag(profile.achievements),
    links: profile.links, preferences: profile.preferences,
    missing: missingFields(profile),
    legend: { verified: 'read from a repository, or confirmed by you with an evidence reference', 'self-reported': 'your resume or your word, no supporting reference', inferred: 'suggested by AI, never used for matching' },
  };
}

// ── get_project_evidence ──────────────────────────────────────
export const EvidenceInput = z.object({ role: z.string().trim().max(200).optional(), skills: z.array(z.string().trim().max(60)).max(30).optional(), jobId: z.string().uuid().optional() });
export async function getProjectEvidenceTool(userId: string, raw: unknown) {
  const b = EvidenceInput.parse(raw ?? {});
  let skills = b.skills ?? [], role = b.role;
  if (b.jobId) {
    const j = await prisma.job.findFirst({ where: { id: b.jobId, OR: [{ source: { not: 'MANUAL' } }, { createdById: userId }] }, select: { title: true, requiredSkills: true, preferredSkills: true } });
    if (!j) throw new AppError('Job not found', 404);
    skills = [...skills, ...j.requiredSkills, ...j.preferredSkills]; role = role ?? j.title;
  }
  const projects = await getProjectEvidence(userId, { role, skills });
  return { projects, note: projects.length ? 'Each project lists what was read from the repository. Features and signals come from files, not from claims.' : 'No analysed repositories match yet. Connect GitHub and run the analysis first.' };
}

// ── analyze_job ───────────────────────────────────────────────
export const AnalyzeInput = z.object({ jobId: z.string().uuid().optional(), text: z.string().trim().min(20).max(50_000).optional(), url: z.string().trim().url().max(1000).optional(), title: z.string().trim().max(200).optional(), company: z.string().trim().max(200).optional() })
  .refine((b) => b.jobId || b.text || b.url, { message: 'Provide jobId, the job description text, or a public job URL' });
export async function analyzeJobTool(userId: string, raw: unknown) {
  const b = AnalyzeInput.parse(raw);
  const jobId = b.jobId ?? (await importJob(userId, b)).jobId;
  const a = await analyzeJob(userId, jobId, { useAi: false });
  return {
    jobId, title: a.job.title, company: a.job.company, deadline: a.extraction.deadline,
    eligibility: { blocked: a.fit.blocked, blockers: a.fit.blockers, checks: a.eligibility },
    requiredSkills: a.extraction.requiredSkills, preferredSkills: a.extraction.preferredSkills, responsibilities: a.extraction.responsibilities,
    relevantEvidence: a.evidence.filter((r) => r.strength === 'STRONG' || r.strength === 'MODERATE'),
    missingQualifications: a.evidence.filter((r) => r.strength === 'WEAK' || r.strength === 'NONE').map((r) => ({ requirement: r.requirement, missingProof: r.missingProof, action: r.action })),
    fit: { score: a.fit.score, category: a.fit.category, components: a.fit.components, disclaimer: a.fit.disclaimer },
    strategy: a.strategy, profileConfirmed: a.profileConfirmed,
  };
}

// ── tailor_application ────────────────────────────────────────
export const TailorInput = z.object({ jobId: z.string().uuid(), parts: z.array(z.enum(['resume', 'answers', 'outreach'])).min(1).default(['resume', 'answers', 'outreach']), questions: z.array(z.string().trim().min(3).max(500)).max(20).optional() });
export async function tailorApplicationTool(userId: string, raw: unknown) {
  const b = TailorInput.parse(raw);
  const { profile } = await need(userId);
  const a = await analyzeJob(userId, b.jobId, { useAi: false });
  const out: Record<string, unknown> = { jobId: b.jobId, title: a.job.title, company: a.job.company, status: 'DRAFT. Nothing has been sent or submitted.' };
  const strong = a.evidence.filter((r) => r.strength === 'STRONG' || (r.strength === 'MODERATE' && r.kind !== 'MANDATORY_RULE'));
  if (b.parts.includes('resume')) {
    out['resume'] = {
      projectsToHighlight: a.strategy.highlightProjects, achievementsToPrioritise: a.strategy.priorityAchievements, bulletsToTailor: a.strategy.bulletsToTailor,
      skillsToEmphasise: strong.filter((r) => r.kind === 'REQUIRED_SKILL' || r.kind === 'PREFERRED_SKILL').map((r) => r.requirement),
      doNotClaim: a.strategy.missingSkills.map((m) => m.skill), note: 'Reorder and emphasise what exists. Skills in doNotClaim are not in your verified profile.',
    };
  }
  if (b.parts.includes('answers')) {
    out['answers'] = (b.questions ?? []).map((q) => {
      const r = answerFromProfile(q, profile);
      return r ? { question: q, answer: r.answer, evidence: r.evidence } : { question: q, answer: null, reason: 'Your profile does not answer this. Write it yourself or add the fact to your profile.' };
    });
  }
  if (b.parts.includes('outreach')) {
    const top = a.strategy.highlightProjects[0];
    const proof = strong[0]?.evidence[0];
    const lines = [`Hi, I'm applying for the ${a.job.title} role at ${a.job.company}.`];
    if (top) lines.push(`Most relevant to this role: my project ${top.name}. ${top.why}`);
    else if (proof) lines.push(`Relevant background: ${proof.text}`);
    lines.push('I would be glad to share more detail. Thank you for your time.');
    out['outreach'] = { draft: lines.join(' '), basis: 'Built only from items in your profile. Review and edit before sending; HireMap never sends it.' };
  }
  return out;
}

// ── prepare_interview ─────────────────────────────────────────
export async function prepareInterviewTool(userId: string, raw: unknown) {
  const { jobId } = z.object({ jobId: z.string().uuid() }).parse(raw);
  await need(userId);
  const a = await analyzeJob(userId, jobId, { useAi: false });
  const questions: { question: string; basis: string; yourEvidence: string | null }[] = [];
  for (const r of a.evidence.filter((x) => x.kind === 'REQUIRED_SKILL').slice(0, 8)) {
    const e = r.evidence[0];
    questions.push(e
      ? { question: `Walk me through how you used ${r.requirement} in ${e.label}. What did you build and what would you change?`, basis: `Required skill: ${r.requirement}`, yourEvidence: e.text }
      : { question: `This role needs ${r.requirement} and your profile has no evidence of it. How would you get productive with it quickly?`, basis: `Gap: ${r.requirement}`, yourEvidence: null });
  }
  for (const resp of a.extraction.responsibilities.slice(0, 3)) questions.push({ question: `How would you approach this part of the role: "${resp}"?`, basis: 'Stated responsibility', yourEvidence: null });
  return {
    jobId, role: a.job.title, company: a.job.company, questions, topicsToRevise: a.strategy.interviewTopics, projectsToBeReadyToDiscuss: a.strategy.highlightProjects.map((p) => p.name),
    note: 'No external research on the company was performed; add what you know about it. Questions come from the posting and your own profile.',
  };
}

// ── get_application_history ───────────────────────────────────
export const HistoryInput = z.object({ status: statusSchema.optional(), limit: z.number().int().min(1).max(100).default(30) });
export async function getApplicationHistoryTool(userId: string, raw: unknown) {
  const b = HistoryInput.parse(raw ?? {});
  const rows = await prisma.application.findMany({ where: { userId, ...(b.status ? { status: b.status } : {}) }, orderBy: { updatedAt: 'desc' }, take: b.limit });
  const jobs = await prisma.job.findMany({ where: { id: { in: rows.map((r) => r.jobId) } }, select: { id: true, title: true, company: true, deadline: true } });
  const byId = new Map(jobs.map((j) => [j.id, j]));
  return {
    applications: rows.map((r) => ({ id: r.id, jobId: r.jobId, title: byId.get(r.jobId)?.title ?? null, company: byId.get(r.jobId)?.company ?? null, status: r.status, appliedAt: r.appliedAt, updatedAt: r.updatedAt, deadline: byId.get(r.jobId)?.deadline ?? null,
      fitAtApply: r.fitScoreAtApply != null ? { score: r.fitScoreAtApply, category: r.fitCategoryAtApply } : null, notes: r.notes, rejectionReason: r.outcomeReason, interviewFeedback: r.interviewFeedback })),
    count: rows.length,
  };
}

// ── update_application ────────────────────────────────────────
export const UpdateInput = z.object({
  applicationId: z.string().uuid().optional(), jobId: z.string().uuid().optional(), status: statusSchema.optional(),
  notes: z.string().trim().max(2000).optional(), reason: z.string().trim().max(500).optional(), interviewFeedback: z.string().trim().max(1000).optional(),
  confirm: z.boolean().default(false),
}).refine((b) => b.applicationId || b.jobId, { message: 'applicationId or jobId is required' }).refine((b) => b.status || b.notes !== undefined || b.reason !== undefined || b.interviewFeedback !== undefined, { message: 'Nothing to update' });
const CONSEQUENTIAL = new Set(['APPLIED', 'REJECTED', 'OFFER', 'WITHDRAWN', 'FAILED']);

/** Records what the user reports. Consequential changes need confirm=true; without it the tool returns what it would do and changes nothing. */
export async function updateApplicationTool(userId: string, raw: unknown) {
  const b = UpdateInput.parse(raw);
  const app = await prisma.application.findFirst({ where: { userId, ...(b.applicationId ? { id: b.applicationId } : { jobId: b.jobId! }) } });
  if (!app && !(b.status && b.jobId)) throw new AppError('Application not found', 404);
  const overwritesNotes = b.notes !== undefined && !!app?.notes && app.notes !== b.notes;
  const reasons: string[] = [];
  if (b.status && CONSEQUENTIAL.has(b.status)) reasons.push(`sets status to ${b.status}`);
  if (overwritesNotes) reasons.push('overwrites existing notes');
  if (reasons.length && !b.confirm) {
    return { applied: false, needsConfirmation: true, wouldDo: { from: app?.status ?? null, status: b.status ?? null, notes: b.notes ?? null }, because: reasons, how: 'Call again with confirm: true after the user agrees.' };
  }
  let saved = app;
  if (b.status && (OUTCOME_STATUSES as readonly string[]).includes(b.status)) {
    saved = await recordOutcome(userId, { applicationId: app?.id, jobId: app ? undefined : b.jobId, status: b.status, reason: b.reason, interviewFeedback: b.interviewFeedback });
  } else if (app) {
    saved = await prisma.application.update({ where: { id: app.id }, data: { ...(b.status ? { status: b.status } : {}), ...(b.reason !== undefined ? { outcomeReason: b.reason || null } : {}), ...(b.interviewFeedback !== undefined ? { interviewFeedback: b.interviewFeedback || null } : {}) } });
  } else {
    const visible = await prisma.job.findFirst({ where: { id: b.jobId!, OR: [{ source: { not: 'MANUAL' } }, { createdById: userId }] }, select: { id: true } });
    if (!visible) throw new AppError('Job not found', 404);
    saved = await prisma.application.create({ data: { userId, jobId: b.jobId!, status: b.status! } });
  }
  if (b.notes !== undefined && saved) saved = await prisma.application.update({ where: { id: saved.id }, data: { notes: b.notes || null } });
  return { applied: true, application: { id: saved!.id, jobId: saved!.jobId, status: saved!.status, notes: saved!.notes }, note: 'Recorded in HireMap only. Nothing was sent to the employer.' };
}

export const TOOL_NAMES = ['get_profile', 'get_project_evidence', 'analyze_job', 'tailor_application', 'prepare_interview', 'get_application_history', 'update_application'] as const;
