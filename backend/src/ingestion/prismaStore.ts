import { prisma } from '../utils/database.js';
import type { IngestStore } from './sync.js';
import type { NormalizedJob } from './types.js';

const TYPE: Record<string, string> = { INTERNSHIP: 'INTERNSHIP', FULL_TIME: 'FULL_TIME', PART_TIME: 'PART_TIME', CONTRACT: 'CONTRACT' };

function data(companyName: string, j: NormalizedJob, now: Date) {
  const s = j.salary;
  return {
    title: j.title, company: companyName, description: j.description, shortDesc: j.description.slice(0, 240),
    type: j.employmentType ? TYPE[j.employmentType]! : 'FULL_TIME', employmentType: j.employmentType,
    domain: j.roleFamily ? [j.roleFamily] : [], roleFamily: j.roleFamily, seniority: j.seniority, workMode: j.workMode,
    location: j.location ?? 'Unspecified', remote: j.workMode === 'REMOTE',
    requiredSkills: j.requiredSkills, preferredSkills: j.preferredSkills,
    experienceMinYears: j.experienceMinYears, experienceMaxYears: j.experienceMaxYears,
    graduationYears: j.graduationYears, degreeRequirement: j.degreeRequirement,
    salaryMin: s?.min != null ? Math.round(s.min) : null, salaryMax: s?.max != null ? Math.round(s.max) : null,
    salaryCurrency: s?.currency ?? null, salaryInterval: s?.interval ?? null,
    publishedAt: j.publishedAt, deadline: j.deadline, applyUrl: j.applyUrl,
    sourceUrl: j.canonicalUrl, canonicalUrl: j.canonicalUrl, contentHash: j.contentHash, fingerprint: j.fingerprint,
    status: 'ACTIVE', active: true, verified: true, lastVerifiedAt: now,
  };
}

export function prismaStore(companyNames: Map<string, string>): IngestStore {
  return {
    async existing(companyId) {
      const rows = await prisma.job.findMany({ where: { companyId }, select: { id: true, externalId: true, contentHash: true, status: true, lastVerifiedAt: true } });
      return new Map(rows.filter((r) => r.externalId).map((r) => [r.externalId!, { id: r.id, contentHash: r.contentHash, status: r.status, lastVerifiedAt: r.lastVerifiedAt }]));
    },
    async insert(companyId, j, now) {
      const clash = await prisma.job.findUnique({ where: { canonicalUrl: j.canonicalUrl }, select: { id: true } });
      if (clash) return 'duplicate';
      await prisma.job.create({ data: { ...data(companyNames.get(companyId) ?? '', j, now), source: j.source, externalId: j.externalId, companyId, firstSeenAt: now, postedAt: j.publishedAt ?? now } });
      return 'created';
    },
    async update(id, j, now) {
      const cur = await prisma.job.findUnique({ where: { id }, select: { company: true } });
      await prisma.job.update({ where: { id }, data: data(cur?.company ?? '', j, now) });
    },
    async touch(ids, now, reactivate) {
      if (ids.length) await prisma.job.updateMany({ where: { id: { in: ids } }, data: { lastVerifiedAt: now, ...(reactivate && { status: 'ACTIVE', active: true }) } });
    },
    async expire(ids, now) {
      if (ids.length) await prisma.job.updateMany({ where: { id: { in: ids } }, data: { status: 'EXPIRED', active: false, lastVerifiedAt: now } });
    },
  };
}
