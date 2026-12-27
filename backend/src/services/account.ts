import { prisma } from '../utils/database.js';
import { AppError } from '../middleware/errorHandler.js';
import { signMcpToken } from '../mcp/server.js';

/** Everything HireMap holds about the user, as JSON. Encrypted AI keys and resume file bytes are left out on purpose. */
export async function exportAccount(userId: string) {
  const [user, profile, evidence, applications, resumes] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, createdAt: true, briefEnabled: true, briefChannel: true } }),
    prisma.candidateProfile.findUnique({ where: { userId }, select: { data: true, confirmedAt: true, updatedAt: true } }),
    prisma.projectEvidence.findMany({ where: { userId }, select: { repoUrl: true, name: true, description: true, language: true, technologies: true, features: true, signals: true, filesRead: true, analyzedAt: true } }),
    prisma.application.findMany({ where: { userId }, select: { jobId: true, status: true, appliedAt: true, notes: true, outcomeReason: true, interviewFeedback: true, fitScoreAtApply: true, fitCategoryAtApply: true, createdAt: true, job: { select: { title: true, company: true } } } }),
    prisma.resumeVersion.findMany({ where: { userId }, select: { id: true, createdAt: true } }).catch(() => []),
  ]);
  return { exportedAt: new Date().toISOString(), account: user, professionalProfile: profile, projectEvidence: evidence, applications, resumeVersions: resumes,
    notIncluded: ['encrypted AI provider keys', 'resume file contents (download them from your profile)'] };
}

/** Permanently deletes the account and everything that cascades from it. The caller must have confirmed. */
export async function deleteAccount(userId: string, confirm: unknown) {
  if (confirm !== 'DELETE') throw new AppError('Send confirm: "DELETE" to permanently delete your account', 400);
  try { await prisma.user.delete({ where: { id: userId } }); }
  catch { throw new AppError('Your account could not be fully deleted. Nothing was removed; contact support.', 409); }
  return { deleted: true, note: 'Your HireMap data is deleted. Your sign-in identity still exists at the identity provider.' };
}

export function createMcpToken(userId: string) {
  const days = 90;
  return { token: signMcpToken(userId, days), expiresInDays: days, config: {
    mcpServers: { hiremap: { command: 'node', args: ['dist/mcp/main.js'], cwd: '<path to HireMap/backend>', env: { HIREMAP_TOKEN: '<token above>', DATABASE_URL: '<your database url>', JWT_SECRET: '<same as the API>' } } },
  } };
}
