import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { trackOnce } from '../services/analytics.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../utils/database.js';
import { CandidateProfile, emptyProfile, mergeParsed, missingFields, parseResume } from '../lib/candidate.js';
import { jobToFacts } from '../lib/eligibility.js';
import { importResume } from '../services/agent.js';
import { evaluateMatch, rankKey, transferable } from '../lib/match.js';

const router = Router();
router.use(authenticate);
const demo = () => (process.env.ALLOW_DEMO_DATA === 'true' ? { source: { not: 'MANUAL' } } : { source: { notIn: ['DEMO', 'MANUAL'] } });
const visible = (uid: string) => ({ OR: [{ ...demo() }, { source: 'MANUAL', createdById: uid }] }); // MANUAL jobs are visible only to their creator
const JOB_SELECT = { id: true, title: true, company: true, description: true, location: true, workMode: true, employmentType: true, roleFamily: true, seniority: true, experienceMinYears: true, graduationYears: true, degreeRequirement: true, requiredSkills: true, preferredSkills: true, sourceUrl: true, applyUrl: true, source: true, lastVerifiedAt: true, status: true } as const;

async function load(userId: string) {
  const row = await prisma.candidateProfile.findUnique({ where: { userId } });
  if (!row) return { row: null, profile: null };
  const parsed = CandidateProfile.safeParse(row.data);
  if (!parsed.success) throw new AppError('Stored profile is invalid; re-import your resume.', 500);
  return { row, profile: parsed.data };
}
const save = (userId: string, profile: CandidateProfile, extra: { sourceResumeId?: string | null; confirmedAt?: Date | null } = {}) =>
  prisma.candidateProfile.upsert({
    where: { userId },
    create: { userId, data: profile as never, ...extra },
    update: { data: profile as never, version: { increment: 1 }, ...extra },
  });

router.get('/', async (req: AuthRequest, res: Response, next) => {
  try {
    const { row, profile } = await load(req.user!.id);
    res.json({ exists: !!row, profile: profile ?? emptyProfile(), version: row?.version ?? 0, confirmedAt: row?.confirmedAt ?? null, sourceResumeId: row?.sourceResumeId ?? null, missing: missingFields(profile ?? emptyProfile()) });
  } catch (e) { next(e); }
});

// Build a draft from an uploaded resume. Deterministic; no AI provider is contacted and no resume text leaves the server.
router.post('/from-resume', async (req: AuthRequest, res: Response, next) => {
  try {
    const { resumeId } = z.object({ resumeId: z.string().uuid() }).parse(req.body);
    res.json(await importResume(req.user!.id, resumeId));
  } catch (e) { next(e); }
});

router.put('/', async (req: AuthRequest, res: Response, next) => {
  try {
    const body = z.object({ profile: CandidateProfile, confirm: z.boolean().optional() }).safeParse(req.body);
    if (!body.success) throw new AppError(`${body.error.issues[0]!.path.join('.')}: ${body.error.issues[0]!.message}`, 400);
    let profile = body.data.profile;
    // Confirming the whole profile promotes resume-extracted facts to candidate-confirmed. AI-inferred facts stay inferred.
    if (body.data.confirm) {
      const up = <T extends { source: string }>(a: T[]) => a.map((x) => (x.source === 'RESUME' ? { ...x, source: 'CONFIRMED' as const } : x));
      profile = { ...profile, education: up(profile.education), experience: up(profile.experience), projects: up(profile.projects), skills: up(profile.skills), certifications: up(profile.certifications), achievements: up(profile.achievements) };
    }
    const row = await save(req.user!.id, profile, body.data.confirm ? { confirmedAt: new Date() } : {});
    res.json({ profile, version: row.version, confirmedAt: row.confirmedAt, missing: missingFields(profile) });
  } catch (e) { next(e); }
});

// One-time import of the profile the user typed into the old localStorage/Firestore-backed screens. Sent by the user's own client.
const Legacy = z.object({
  college: z.string().max(200).optional(), branch: z.string().max(120).optional(), cgpa: z.string().max(10).optional(), graduationYear: z.string().max(4).optional(),
  skills: z.array(z.string().max(60)).max(120).optional(), targetRole: z.string().max(80).optional(), preferredLocation: z.string().max(80).optional(),
  openToRelocate: z.boolean().optional(), weeklyHours: z.string().max(4).optional(), github: z.string().max(100).optional(),
  projects: z.array(z.object({ name: z.string().max(200), desc: z.string().max(1500).optional(), skills: z.array(z.string().max(60)).max(30).optional(), link: z.string().max(300).optional() })).max(20).optional(),
});
router.post('/import-legacy', async (req: AuthRequest, res: Response, next) => {
  try {
    const l = Legacy.parse(req.body);
    const { profile: cur } = await load(req.user!.id);
    const p = cur ?? emptyProfile();
    const C = { source: 'CONFIRMED' as const, evidence: 'Entered by you in the earlier profile screen' };
    const year = /^(19|20)\d{2}$/.test(l.graduationYear ?? '') ? Number(l.graduationYear) : null;
    const cg = Number(l.cgpa); const cgpa = l.cgpa && Number.isFinite(cg) && cg > 0 && cg <= 10 ? cg : null;
    if (!p.education.some((e) => e.source === 'CONFIRMED') && (l.college || l.branch || year)) p.education.unshift({ institution: l.college || null, degree: null, field: l.branch || null, graduationYear: year, cgpa, ...C });
    const have = new Set(p.skills.map((s) => s.name.toLowerCase()));
    for (const s of l.skills ?? []) if (s.trim() && !have.has(s.trim().toLowerCase())) { p.skills.push({ name: s.trim(), ...C }); have.add(s.trim().toLowerCase()); }
    const pn = new Set(p.projects.map((x) => x.name.toLowerCase()));
    for (const x of l.projects ?? []) if (x.name.trim() && !pn.has(x.name.trim().toLowerCase())) p.projects.push({ name: x.name.trim(), description: x.desc ?? '', skills: x.skills ?? [], link: x.link || null, ...C });
    if (l.targetRole && !p.preferences.targetRoles.length) p.preferences.targetRoles = [l.targetRole];
    if (l.preferredLocation && !p.preferences.locations.length) p.preferences.locations = [l.preferredLocation];
    if (l.openToRelocate !== undefined && p.preferences.willingToRelocate == null) p.preferences.willingToRelocate = l.openToRelocate;
    if (l.weeklyHours && Number(l.weeklyHours) >= 0 && p.preferences.weeklyLearningHours == null) p.preferences.weeklyLearningHours = Math.min(80, Math.round(Number(l.weeklyHours)));
    if (l.github && !p.links.github) p.links.github = /^https?:/.test(l.github) ? l.github : `https://github.com/${l.github.replace(/^@/, '')}`;
    const out = CandidateProfile.parse(p);
    const row = await save(req.user!.id, out);
    res.json({ profile: out, version: row.version, missing: missingFields(out) });
  } catch (e) { next(e); }
});

router.get('/transferable', async (req: AuthRequest, res: Response, next) => {
  try { const { profile } = await load(req.user!.id); res.json(profile ? transferable(profile) : []); } catch (e) { next(e); }
});

// Ranked matches. Evaluates the newest 400 matching active listings; the cap is reported so the UI can say so.
router.get('/matches', async (req: AuthRequest, res: Response, next) => {
  try {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), roleFamily: z.string().optional(), company: z.string().optional(), employmentType: z.string().optional(), eligibility: z.string().optional() }).parse(req.query);
    const { profile } = await load(req.user!.id);
    if (!profile) throw new AppError('Create your candidate profile first (upload a resume or fill it in).', 409);
    const where = { status: 'ACTIVE', ...visible(req.user!.id), ...(q.roleFamily && { roleFamily: q.roleFamily }), ...(q.employmentType && { employmentType: q.employmentType }), ...(q.company && { company: { equals: q.company, mode: 'insensitive' as const } }) };
    const [jobs, total] = await Promise.all([prisma.job.findMany({ where, select: JOB_SELECT, orderBy: { postedAt: 'desc' }, take: 400 }), prisma.job.count({ where })]);
    const wanted = q.eligibility?.split(',');
    const rows = jobs.map((j) => ({ j, m: evaluateMatch(profile, jobToFacts(j)) }))
      .filter(({ m }) => !wanted || wanted.includes(m.eligibility.status)).sort((a, b) => rankKey(a.m) - rankKey(b.m)).slice(0, q.limit);
    if (rows.some(({ m }) => m.eligibility.status === 'ELIGIBLE')) void trackOnce(req.user!.id, 'eligible_job_discovered');
    res.json({
      evaluated: jobs.length, totalMatchingFilters: total, label: "Compatibility is HireMap's estimate from the posting text and your profile. It is not an employer ATS score or a chance of getting an interview.",
      matches: rows.map(({ j, m }) => ({ jobId: j.id, title: j.title, company: j.company, location: j.location, source: j.source, url: j.applyUrl ?? j.sourceUrl, score: m.score, eligibility: m.eligibility.status, recommendation: m.recommendation, headline: m.headline })),
    });
  } catch (e) { next(e); }
});

router.get('/matches/:jobId', async (req: AuthRequest, res: Response, next) => {
  try {
    const { profile } = await load(req.user!.id);
    if (!profile) throw new AppError('Create your candidate profile first.', 409);
    const job = await prisma.job.findFirst({ where: { id: String(req.params['jobId']), ...visible(req.user!.id) }, select: JOB_SELECT });
    if (!job) throw new AppError('Job not found', 404);
    res.json({ jobId: job.id, profileComplete: missingFields(profile).length === 0, ...evaluateMatch(profile, jobToFacts(job)),
      disclaimer: "HireMap's estimate from the posting text and your profile. Not an employer ATS score or a prediction of interview outcomes." });
  } catch (e) { next(e); }
});

export default router;
