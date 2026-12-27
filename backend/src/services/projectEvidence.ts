import { prisma } from '../utils/database.js';
import type { RepoEvidence } from '../lib/github.js';
import { canon } from '../lib/skills.js';

/** Stores what was read from each repository. One row per user and repository; re-analysis updates it. */
export async function saveProjectEvidence(userId: string, repos: RepoEvidence[]) {
  for (const r of repos) {
    const data = { name: r.name, description: r.description, language: r.language, technologies: r.skills, features: r.features, signals: r.signals, filesRead: r.filesRead, defaultBranch: r.defaultBranch, analyzedAt: new Date() };
    await prisma.projectEvidence.upsert({ where: { userId_repoUrl: { userId, repoUrl: r.url } }, create: { userId, repoUrl: r.url, ...data }, update: data });
  }
}

export interface RoleQuery { role?: string | undefined; skills?: string[] | undefined }
const words = (s: string) => s.toLowerCase().match(/[a-z][a-z0-9+#.]{2,}/g) ?? [];

/** Repositories ranked by overlap with the role's skills and words. Returns the facts and what was read, never a verdict. */
export async function getProjectEvidence(userId: string, q: RoleQuery = {}, limit = 5) {
  const rows = await prisma.projectEvidence.findMany({ where: { userId }, orderBy: { analyzedAt: 'desc' }, take: 50 });
  const want = new Set((q.skills ?? []).map(canon));
  const roleWords = new Set(words(q.role ?? ''));
  const scored = rows.map((r) => {
    const techHits = r.technologies.filter((t) => want.has(canon(t)));
    const textHits = words(`${r.name} ${r.description} ${r.features.join(' ')}`).filter((w) => roleWords.has(w));
    return { r, techHits, score: techHits.length * 3 + new Set(textHits).size };
  });
  const ranked = (want.size || roleWords.size ? scored.filter((s) => s.score > 0) : scored).sort((a, b) => b.score - a.score).slice(0, limit);
  return ranked.map(({ r, techHits, score }) => ({
    name: r.name, url: r.repoUrl, description: r.description, language: r.language, technologies: r.technologies, features: r.features,
    codeSignals: r.signals, filesRead: r.filesRead, matchedSkills: techHits, relevance: score, analyzedAt: r.analyzedAt,
    basis: r.filesRead.length ? 'repository files' : 'repository metadata only',
  }));
}
