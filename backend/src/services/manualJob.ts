import { normalize, sha } from '../ingestion/normalize.js';
import { prisma } from '../utils/database.js';

export interface ManualJobInput { url: string | null; title: string; company: string; description: string; location?: string | undefined; deadline?: Date | null }

/** A pasted description or imported URL, stored as the user's private, UNVERIFIED listing. Shared by Radar's manual import and the agent. */
export async function createManualJob(uid: string, p: ManualJobInput) {
  const url = p.url ?? `https://pasted.hiremap.invalid/${sha(`${uid}|${p.title}|${p.description}`).slice(0, 24)}`;
  const n = normalize({ externalId: sha(`${uid}|${url}`).slice(0, 24), title: p.title, description: p.description, descriptionIsHtml: false, url, applyUrl: p.url ?? undefined, location: p.location, ...(p.deadline ? { applicationDeadline: p.deadline } : {}) }, 'MANUAL', p.company);
  return prisma.job.upsert({
    where: { source_externalId: { source: 'MANUAL', externalId: n.externalId } },
    update: { description: n.description, title: n.title, deadline: n.deadline },
    create: {
      source: 'MANUAL', externalId: n.externalId, createdById: uid, title: n.title, company: p.company, description: n.description,
      type: n.employmentType ?? 'FULL_TIME', employmentType: n.employmentType, roleFamily: n.roleFamily, seniority: n.seniority, workMode: n.workMode,
      location: n.location ?? 'Unspecified', remote: n.workMode === 'REMOTE', domain: n.roleFamily ? [n.roleFamily] : [],
      requiredSkills: n.requiredSkills, preferredSkills: n.preferredSkills, experienceMinYears: n.experienceMinYears, experienceMaxYears: n.experienceMaxYears,
      graduationYears: n.graduationYears, degreeRequirement: n.degreeRequirement, applyUrl: n.applyUrl, deadline: n.deadline,
      // unique per user so two users importing the same URL do not collide
      sourceUrl: `${n.canonicalUrl}#manual-${uid}`, contentHash: n.contentHash, fingerprint: n.fingerprint, status: 'UNVERIFIED', verified: false,
    },
  });
}
