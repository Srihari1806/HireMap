// Common contract for every job source. Adding a source = implementing SourceAdapter and registering it.
export type AtsProvider = 'GREENHOUSE' | 'LEVER';

/** What an adapter returns: the source's data, lightly typed, nothing inferred. */
export interface RawListing {
  externalId: string;
  title: string;
  /** Plain or HTML text exactly as the source gave it. Untrusted. */
  description: string;
  descriptionIsHtml: boolean;
  url: string;
  applyUrl?: string;
  location?: string;
  department?: string;
  commitment?: string;      // e.g. "full time", "Intern"
  workplaceType?: string;   // Lever: onsite|hybrid|remote
  publishedAt?: Date;
  updatedAt?: Date;
  applicationDeadline?: Date;
  salary?: { min?: number; max?: number; currency?: string; interval?: string };
}

export interface FetchContext {
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  log: (msg: string, meta?: Record<string, unknown>) => void;
}

export interface SourceAdapter {
  readonly provider: AtsProvider;
  /** Fetch every current listing of a board, handling pagination. Throws on a failed fetch. */
  fetchAll(boardId: string, ctx: FetchContext): Promise<RawListing[]>;
}

/** Output of the normalizer. `null` / [] always mean "unknown", never a guess. */
export interface NormalizedJob {
  source: AtsProvider | 'MANUAL';
  externalId: string;
  title: string;
  description: string;           // plain text
  canonicalUrl: string;
  applyUrl: string | null;
  location: string | null;
  workMode: 'REMOTE' | 'HYBRID' | 'ONSITE' | null;
  employmentType: 'INTERNSHIP' | 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | null;
  roleFamily: string | null;
  seniority: 'INTERN' | 'ENTRY' | 'SENIOR' | 'LEAD' | 'EXECUTIVE' | null;
  experienceMinYears: number | null;
  experienceMaxYears: number | null;
  graduationYears: number[];
  degreeRequirement: string | null;
  requiredSkills: string[];
  preferredSkills: string[];
  salary: { min: number | null; max: number | null; currency: string | null; interval: string | null } | null;
  publishedAt: Date | null;
  deadline: Date | null;
  contentHash: string;
  fingerprint: string;
}
