import { Router } from 'express';
import type { Response } from 'express';
import multer from 'multer';
import crypto from 'crypto';
import { createRequire } from 'module';
import { z } from 'zod';
import { extractDocxText } from '../lib/docx.js';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { track } from '../services/analytics.js';
import { prisma } from '../utils/database.js';
import { detectResumeFile, MAX_RESUME_BYTES } from '../lib/fileSignature.js';
import { scoreResume } from '../lib/ats.js';
import { deleteStoredFile, storedFilePath } from '../services/resumeStorage.js';
import { logger } from '../utils/logger.js';

const router = Router();
router.use(authenticate);

const MAX_RESUMES_PER_USER = 10;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_RESUME_BYTES, files: 1 } });

const require = createRequire(import.meta.url);

async function extractPdfText(buf: Buffer): Promise<string | null> {
  try {
    const pdf = require('pdf-parse/lib/pdf-parse.js') as (b: Buffer) => Promise<{ text: string }>;
    const out = await Promise.race([
      pdf(buf),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('pdf parse timeout')), 15_000)),
    ]);
    return out.text.replace(/\u0000/g, '').trim().slice(0, 200_000) || null;
  } catch (err) {
    logger.warn('PDF text extraction failed', { message: (err as Error).message });
    return null;
  }
}

const id = (req: AuthRequest) => String(req.params['id']);

async function ownedResume(req: AuthRequest) {
  const r = await prisma.resume.findFirst({ where: { id: id(req), userId: req.user!.id } });
  if (!r) throw new AppError('Resume not found', 404); // same answer for "not yours" and "does not exist"
  return r;
}

const publicResume = (r: { id: string; fileName: string; createdAt: Date; sizeBytes: number | null; mimeType: string | null; extractedText: string | null }) => ({
  id: r.id, fileName: r.fileName, createdAt: r.createdAt, sizeBytes: r.sizeBytes, mimeType: r.mimeType,
  textExtracted: !!r.extractedText,
});

// POST /api/resume/upload  (multipart field "resume")
router.post('/upload', (req, res, next) => {
  upload.single('resume')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      return next(new AppError(err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the 5 MB limit' : err.message, 400));
    }
    next(err);
  });
}, async (req: AuthRequest, res: Response, next) => {
  try {
    if (!req.file) throw new AppError('No file uploaded', 400);
    const detected = detectResumeFile(req.file.buffer);
    if (!detected) throw new AppError('Only valid PDF or DOCX files are accepted', 400);

    const count = await prisma.resume.count({ where: { userId: req.user!.id } });
    if (count >= MAX_RESUMES_PER_USER) throw new AppError(`Resume limit reached (${MAX_RESUMES_PER_USER}). Delete one first.`, 409);

    const text = detected.kind === 'pdf' ? await extractPdfText(req.file.buffer) : extractDocxText(req.file.buffer);
    const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    // Strip path components and control characters from the display name only; it is never used as a path.
    const safeName = req.file.originalname.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 120) || `resume${detected.ext}`;

    const resume = await prisma.resume.create({
      data: {
        userId: req.user!.id, fileName: safeName, filePath: 'db', fileData: req.file.buffer,
        mimeType: detected.mime, sizeBytes: req.file.size, sha256, extractedText: text,
      },
    });

    track(req.user!.id, 'resume_uploaded');
    res.status(201).json({
      resume: publicResume(resume),
      extraction: text
        ? { status: 'ok', characters: text.length }
        : { status: 'unavailable', reason: detected.kind === 'docx' ? 'Could not read text from this DOCX' : 'No selectable text found (scanned PDF?)' },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/resume/list
router.get('/list', async (req: AuthRequest, res: Response, next) => {
  try {
    const rows = await prisma.resume.findMany({
      where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' },
      select: { id: true, fileName: true, createdAt: true, sizeBytes: true, mimeType: true, extractedText: true },
    });
    res.json(rows.map(publicResume));
  } catch (err) { next(err); }
});

// GET /api/resume/ats-history
router.get('/ats-history', async (req: AuthRequest, res: Response, next) => {
  try {
    res.json(await prisma.aTSCheck.findMany({
      where: { userId: req.user!.id }, orderBy: { createdAt: 'desc' }, take: 50,
      select: { id: true, overallScore: true, targetRole: true, createdAt: true, keywordScore: true, formattingScore: true, resumeId: true },
    }));
  } catch (err) { next(err); }
});

const atsSchema = z.object({
  resumeId: z.string().uuid(),
  jobId: z.string().uuid().optional(),
  keywords: z.array(z.string().trim().min(1).max(60)).max(60).optional(),
  targetRole: z.string().trim().max(120).optional(),
});

// POST /api/resume/ats-check  — deterministic; same inputs always give the same result.
router.post('/ats-check', async (req: AuthRequest, res: Response, next) => {
  try {
    const parsed = atsSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message, 400);
    const { resumeId, jobId, keywords, targetRole } = parsed.data;

    const resume = await prisma.resume.findFirst({ where: { id: resumeId, userId: req.user!.id }, select: { extractedText: true } });
    if (!resume) throw new AppError('Resume not found', 404);
    if (!resume.extractedText) throw new AppError('No extracted text for this resume, so it cannot be analysed. Upload a text-based PDF.', 422);

    let required = keywords ?? [];
    let preferred: string[] = [];
    let role = targetRole;
    if (jobId) {
      const job = await prisma.job.findFirst({ where: { id: jobId, status: { not: 'EXPIRED' }, OR: [{ source: { not: 'MANUAL' } }, { createdById: req.user!.id }] }, select: { title: true, requiredSkills: true, preferredSkills: true } });
      if (!job) throw new AppError('Job not found', 404);
      required = job.requiredSkills; preferred = job.preferredSkills; role = role ?? job.title;
    }

    const r = scoreResume({ resumeText: resume.extractedText, requiredKeywords: required, preferredKeywords: preferred });
    const saved = await prisma.aTSCheck.create({
      data: {
        userId: req.user!.id, resumeId, jobId: jobId ?? null, targetRole: role ?? null,
        overallScore: r.overall ?? r.sectionScore, keywordScore: r.keywordScore ?? 0, formattingScore: r.sectionScore,
        experienceScore: r.sections.experience ? 100 : 0, educationScore: r.sections.education ? 100 : 0, skillsScore: r.sections.skills ? 100 : 0,
        matchedKeywords: [...r.requiredMatched, ...r.preferredMatched],
        missingKeywords: [...r.requiredMissing, ...r.preferredMissing],
        strengths: [], improvements: r.notes, suggestions: r as never,
      },
    });
    res.json({
      id: saved.id, createdAt: saved.createdAt, result: r,
      disclaimer: "HireMap's estimate of keyword and structure coverage. It is not an employer's ATS score and does not predict interview outcomes.",
    });
  } catch (err) { next(err); }
});

// GET /api/resume/:id/file  — authenticated download, owner only
router.get('/:id/file', async (req: AuthRequest, res: Response, next) => {
  try {
    const r = await ownedResume(req);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const headers = { 'Content-Type': r.mimeType ?? 'application/octet-stream' };
    if (r.fileData) {
      res.set(headers).attachment(r.fileName).send(Buffer.from(r.fileData));
      return;
    }
    // Files uploaded before database storage may still be on disk.
    if (!r.storageKey) throw new AppError('File is not available', 404);
    res.download(storedFilePath(r.storageKey), r.fileName, { headers }, (e) => {
      if (e && !res.headersSent) next(new AppError('File is not available', 404));
    });
  } catch (err) { next(err); }
});

// DELETE /api/resume/:id  — removes the stored file and the row (ATS checks keep history, link is cleared)
router.delete('/:id', async (req: AuthRequest, res: Response, next) => {
  try {
    const r = await ownedResume(req);
    await prisma.$transaction([
      prisma.aTSCheck.updateMany({ where: { resumeId: r.id }, data: { resumeId: null } }),
      prisma.resume.delete({ where: { id: r.id } }),
    ]);
    if (r.storageKey) await deleteStoredFile(r.storageKey);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// AI-backed features are not available until the BYOK generation path ships (Sprint 4). Say so honestly.
const notImplemented = (feature: string) => (_req: AuthRequest, _res: Response, next: (e?: unknown) => void) =>
  next(new AppError(`${feature} is not implemented yet. It requires a connected AI provider (planned for Sprint 4).`, 501));
router.post('/enhance-section', notImplemented('Section enhancement'));
router.post('/cover-letter', notImplemented('Cover letter generation'));

export default router;
