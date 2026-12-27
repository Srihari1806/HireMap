import { prisma } from '../utils/database.js';
import { AppError } from '../middleware/errorHandler.js';
import { CandidateProfile } from '../lib/candidate.js';
import { jobToFacts } from '../lib/eligibility.js';
import { evaluateMatch } from '../lib/match.js';
import { canon } from '../lib/skills.js';

/** Deterministic, alias-aware skill coverage (0-100). */
export function skillMatch(userSkills: string[], jobSkills: string[]) {
  const have = new Set(userSkills.map(canon));
  const need = jobSkills.map((s) => s.trim()).filter(Boolean);
  const missing = need.filter((s) => !have.has(canon(s)));
  const coverage = need.length ? ((need.length - missing.length) / need.length) * 100 : 100;
  return { coverage, missing };
}

export class IntelligenceService {
  /**
   * Eligibility + evidence-backed compatibility for one job. Fully deterministic: no AI provider is contacted and
   * no profile text leaves the server. (AI-assisted explanations will be opt-in with explicit consent, Sprint 4.)
   */
  static async evaluateFit(userId: string, jobId: string) {
    const [row, job] = await Promise.all([
      prisma.candidateProfile.findUnique({ where: { userId } }),
      prisma.job.findFirst({ where: { id: jobId, OR: [{ source: { not: 'MANUAL' } }, { createdById: userId }] } }),
    ]);
    if (!job) throw new AppError('Job not found', 404);
    if (!row) throw new AppError('Create your candidate profile first.', 409);
    return evaluateMatch(CandidateProfile.parse(row.data), jobToFacts(job));
  }

  /** Counts derived from stored data only. */
  static async getIntelligenceStats(userId: string) {
    const [row, applications] = await Promise.all([
      prisma.candidateProfile.findUnique({ where: { userId } }),
      prisma.application.count({ where: { userId } }),
    ]);
    const p = row ? CandidateProfile.parse(row.data) : null;
    return {
      applications,
      profileExists: !!p, profileConfirmed: !!row?.confirmedAt,
      skills: p?.skills.length ?? 0, projects: p?.projects.length ?? 0, experienceEntries: p?.experience.length ?? 0,
    };
  }
}
