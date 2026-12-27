/**
 * HireMap API Client
 * Centralizes all backend API calls with auth token injection
 */

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

// ── Token Management ──────────────────────────────────────────
export const tokenStorage = {
  get: (): string | null => localStorage.getItem('hm_token'),
  set: (token: string): void => localStorage.setItem('hm_token', token),
  clear: (): void => localStorage.removeItem('hm_token'),
};

// ── Core Fetch Wrapper ────────────────────────────────────────
export async function apiFetch<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = tokenStorage.get();

  const headers: Record<string, string> = {
    ...(options.body && !(options.body instanceof FormData)
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string>),
  };

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `API error: ${response.status}`);
  }

  return data as T;
}

// ── Auth API ──────────────────────────────────────────────────
export const authAPI = {
  // Exchanges a verified Firebase ID token for a HireMap API token (creates the user on first sign-in)
  register: (payload: { idToken: string; name?: string }) =>
    apiFetch<{ token: string; user: User; isNew: boolean }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () => apiFetch<User>('/api/auth/me'),

  updateProfile: (data: Partial<ProfileUpdate>) =>
    apiFetch<User>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
};

// ── Jobs API ──────────────────────────────────────────────────
export const jobsAPI = {
  list: (filters: JobFilters = {}) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    });
    return apiFetch<JobListResponse>(`/api/jobs?${params}`);
  },

  get: (id: string) => apiFetch<JobDetail>(`/api/jobs/${id}`),

  stats: () => apiFetch<JobStats>('/api/jobs/stats/overview'),

  save: (jobId: string) =>
    apiFetch(`/api/jobs/${jobId}/save`, { method: 'POST' }),

  updateStatus: (jobId: string, status: ApplicationStatus, notes?: string) =>
    apiFetch(`/api/jobs/${jobId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, notes }),
    }),

  applications: () => apiFetch<Application[]>('/api/jobs/user/applications'),
};

// ── Resume API ────────────────────────────────────────────────
export const resumeAPI = {
  upload: async (file: File): Promise<ResumeUploadResponse> => {
    const formData = new FormData();
    formData.append('resume', file);
    return apiFetch('/api/resume/upload', {
      method: 'POST',
      body: formData,
    });
  },

  atsCheck: (params: { targetRole?: string; resumeId?: string; jobId?: string }) =>
    apiFetch<ATSCheckResult>('/api/resume/ats-check', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  atsHistory: () => apiFetch<ATSCheckSummary[]>('/api/resume/ats-history'),

  list: () => apiFetch<ResumeInfo[]>('/api/resume/list'),

  enhanceSection: (section: string, content: string, targetRole?: string) =>
    apiFetch<{ enhanced: string }>('/api/resume/enhance-section', {
      method: 'POST',
      body: JSON.stringify({ section, content, targetRole }),
    }),

  generateCoverLetter: (params: {
    targetRole: string;
    company: string;
    tone?: 'professional' | 'enthusiastic' | 'formal';
  }) =>
    apiFetch<{ coverLetter: string }>('/api/resume/cover-letter', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
};

// ── Roadmap API ───────────────────────────────────────────────
export const roadmapAPI = {
  generate: (params: {
    targetRole: string;
    targetCompany?: string;
    durationWeeks?: number;
    currentSkills?: string[];
  }) =>
    apiFetch<RoadmapGenerateResponse>('/api/roadmap/generate', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  list: () => apiFetch<RoadmapSummary[]>('/api/roadmap'),

  get: (id: string) => apiFetch<RoadmapDetail>(`/api/roadmap/${id}`),

  markTask: (roadmapId: string, weekId: string, taskId: string, done: boolean) =>
    apiFetch(`/api/roadmap/${roadmapId}/week/${weekId}/task`, {
      method: 'PATCH',
      body: JSON.stringify({ taskId, done }),
    }),

  skillGap: (params: { targetRole: string; jobId?: string }) =>
    apiFetch<SkillGapResult>('/api/roadmap/skill-gap', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  delete: (id: string) =>
    apiFetch(`/api/roadmap/${id}`, { method: 'DELETE' }),
};

// ── Types ─────────────────────────────────────────────────────
export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  college?: string;
  branch?: string;
  cgpa?: number;
  graduationYear?: number;
  location?: string;
  bio?: string;
  github?: string;
  leetcode?: string;
  skills: string[];
  targetRoles: string[];
  readinessScore: number;
  createdAt: string;
}

export interface ProfileUpdate {
  college: string;
  branch: string;
  cgpa: number;
  graduationYear: number;
  location: string;
  bio: string;
  github: string;
  leetcode: string;
  skills: string[];
  targetRoles: string[];
  preferredLocs: string[];
  jobFocus: string;
  weeklyHours: number;
}

export interface JobItem {
  id: string;
  title: string;
  company: string;
  type: string;
  domain: string[];
  location: string;
  remote: boolean;
  salaryMin?: number;
  salaryMax?: number;
  stipend?: string;
  ctc?: string;
  requiredSkills: string[];
  minCgpa?: number;
  source: string;
  sourceUrl: string;
  verified: boolean;
  openings?: number;
  applicants?: number;
  postedAt: string;
  deadline?: string;
  shortDesc?: string;
  // Computed on backend if authenticated
  matchScore?: number;
  missingSkills?: string[];
}

export interface JobDetail extends JobItem {
  description: string;
  preferredSkills: string[];
}

export interface JobListResponse {
  jobs: JobItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

export interface JobStats {
  totalJobs: number;
  internships: number;
  remoteJobs: number;
  fullTimeJobs: number;
}

export type ApplicationStatus =
  | 'DISCOVERED' | 'SAVED' | 'PREPARING' | 'AWAITING_INFORMATION' | 'AWAITING_APPROVAL' | 'READY_TO_APPLY'
  | 'APPLIED' | 'SHORTLISTED' | 'PHONE_SCREEN' | 'ASSESSMENT' | 'INTERVIEW' | 'OFFER' | 'REJECTED' | 'WITHDRAWN' | 'FAILED';

export interface Application {
  id: string;
  status: ApplicationStatus;
  notes?: string;
  appliedAt?: string;
  createdAt: string;
  job: Pick<JobItem, 'id' | 'title' | 'company' | 'type' | 'location' | 'remote' | 'stipend' | 'ctc'> & { deadline?: string | null; applyUrl?: string | null; sourceUrl?: string };
}

// ── Opportunity Radar ─────────────────────────────────────────
export interface RadarJob {
  id: string; companyId?: string | null; title: string; company: string; source: string; sourceUrl: string; applyUrl: string | null;
  location: string; description?: string | null; employmentType: string | null; roleFamily: string | null;
  seniority: string | null; workMode: string | null; experienceMinYears: number | null; experienceMaxYears: number | null;
  graduationYears: number[]; degreeRequirement: string | null; requiredSkills: string[]; preferredSkills: string[];
  salaryMin: number | null; salaryMax: number | null; salaryCurrency: string | null; salaryInterval: string | null;
  publishedAt: string | null; firstSeenAt: string; lastVerifiedAt: string | null; status: string; deadline: string | null;
}
export interface IngestionRunRow { id: string; status: string; startedAt: string; finishedAt: string | null; fetched: number; created: number; updated: number; unchanged: number; expired: number; duplicates: number; skipped: number; error: string | null; trigger: string; company: { name: string } }
export interface RadarFacets {
  total: number; lastIngestionAt: string | null; coverage: string;
  roleFamily: { value: string; count: number }[]; employmentType: { value: string; count: number }[];
  workMode: { value: string; count: number }[]; source: { value: string; count: number }[];
}
export interface RadarCompany { id: string; name: string; atsProvider: string; listingCount: number; lastSuccessAt: string | null; lastError: string | null; status: string }
export const radarAPI = {
  list: (filters: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => { if (v !== undefined && v !== '') params.set(k, String(v)); });
    return apiFetch<{ jobs: RadarJob[]; pagination: JobListResponse['pagination'] }>(`/api/jobs?${params}`);
  },
  facets: () => apiFetch<RadarFacets>('/api/radar/facets'),
  companies: () => apiFetch<RadarCompany[]>('/api/radar/companies'),
  searches: () => apiFetch<{ id: string; name: string; filters: Record<string, string> }[]>('/api/radar/searches'),
  saveSearch: (name: string, filters: Record<string, string>) => apiFetch('/api/radar/searches', { method: 'POST', body: JSON.stringify({ name, filters }) }),
  deleteSearch: (id: string) => apiFetch(`/api/radar/searches/${id}`, { method: 'DELETE' }),
  watchlist: () => apiFetch<string[]>('/api/radar/watchlist'),
  watch: (companyId: string) => apiFetch(`/api/radar/watchlist/${companyId}`, { method: 'PUT' }),
  unwatch: (companyId: string) => apiFetch(`/api/radar/watchlist/${companyId}`, { method: 'DELETE' }),
  runs: () => apiFetch<IngestionRunRow[]>('/api/radar/admin/runs'),
  seed: () => apiFetch<{ companies: number }>('/api/radar/admin/seed', { method: 'POST' }),
  syncCompany: (id: string) => apiFetch<Record<string, unknown>>(`/api/radar/admin/sync/${id}`, { method: 'POST' }),
  addManual: (b: { url: string; title: string; company: string; description: string; location?: string }) =>
    apiFetch<RadarJob>('/api/radar/manual', { method: 'POST', body: JSON.stringify(b) }),
};

export interface JobFilters {
  page?: number;
  limit?: number;
  type?: string;
  domain?: string;
  location?: string;
  remote?: boolean;
  search?: string;
  source?: string;
  minSalary?: number;
  sortBy?: 'latest' | 'salary' | 'match';
  skills?: string;
}

export interface ResumeUploadResponse {
  resume: { id: string; fileName: string; createdAt: string };
  parsed: {
    name?: string;
    email?: string;
    skills: string[];
    education: { degree: string; institution: string }[];
    experienceCount: number;
    projectCount: number;
  };
  message: string;
}

export interface ATSCheckResult {
  id: string;
  overallScore: number;
  breakdown: {
    keywords: number;
    formatting: number;
    experience: number;
    education: number;
    skills: number;
  };
  matchedKeywords: string[];
  missingKeywords: string[];
  strengths: string[];
  improvements: string[];
  suggestions: {
    section: string;
    issue: string;
    fix: string;
    priority: 'high' | 'medium' | 'low';
  }[];
  createdAt: string;
}

export interface ATSCheckSummary {
  id: string;
  overallScore: number;
  targetRole?: string;
  createdAt: string;
  keywordScore: number;
  formattingScore: number;
  experienceScore: number;
}

export interface ResumeInfo {
  id: string;
  fileName: string;
  createdAt: string;
}

export interface RoadmapTask {
  id: string;
  text: string;
  type: 'learn' | 'practice' | 'build' | 'apply';
  link?: string;
  done: boolean;
  estimatedHours: number;
}

export interface RoadmapResource {
  title: string;
  url: string;
  type: 'video' | 'article' | 'course' | 'book' | 'tool';
  free: boolean;
}

export interface RoadmapWeek {
  id: string;
  weekNumber: number;
  title: string;
  focus: string;
  tasks: RoadmapTask[];
  resources: RoadmapResource[];
  completed: boolean;
  completedAt?: string;
}

export interface RoadmapDetail {
  id: string;
  title: string;
  targetRole: string;
  targetCompany?: string;
  durationWeeks: number;
  skillGaps: string[];
  weeks: RoadmapWeek[];
  progress: number;
  completedAt?: string;
  createdAt: string;
}

export interface RoadmapSummary {
  id: string;
  title: string;
  targetRole: string;
  durationWeeks: number;
  progress: number;
  completedAt?: string;
  createdAt: string;
  weeks: { weekNumber: number; title: string; completed: boolean }[];
}

export interface RoadmapGenerateResponse {
  roadmap: RoadmapDetail;
  skillGap: SkillGapResult;
  message: string;
}

export interface SkillGapResult {
  targetRole: string;
  userSkills: string[];
  requiredSkills: string[];
  matchScore: number;
  missingSkills: string[];
  niceToHaveSkills: string[];
  estimatedWeeksToClose: number;
}

// ── BYO AI ────────────────────────────────────────────────────
export type AIProvider = 'openai' | 'anthropic' | 'gemini' | 'groq' | 'openrouter' | 'local';

export interface AIConfig {
  provider: AIProvider; model: string; baseUrl: string | null; hasKey: boolean; keyLast4: string | null;
  monthlyBudgetUsd: number; inputPricePerM: number; outputPricePerM: number; maxRunsPerHour: number; killSwitch: boolean;
  dailyCallLimit: number; maxCallsPerTask: number; consent: boolean; consentAt: string | null;
}
export type AIConfigInput = Omit<AIConfig, 'hasKey' | 'keyLast4' | 'killSwitch' | 'consent' | 'consentAt'> & { apiKey?: string };

export interface LLMCallLog {
  id: string; provider: string; model: string; purpose: string; inputTokens: number; outputTokens: number;
  costUsd: number; cached: boolean; ok: boolean; error: string | null; latencyMs: number; createdAt: string;
}
export interface AuditEntry { id: string; action: string; detail: Record<string, unknown>; createdAt: string }

export const aiAPI = {
  getConfig: () => apiFetch<{ config: AIConfig | null; providers: AIProvider[]; allowLocal: boolean }>('/api/ai/config'),
  saveConfig: (c: AIConfigInput) => apiFetch<{ config: AIConfig }>('/api/ai/config', { method: 'PUT', body: JSON.stringify(c) }),
  test: () => apiFetch<{ ok: boolean; reply: string; costUsd: number }>('/api/ai/test', { method: 'POST' }),
  usage: () => apiFetch<{ monthSpendUsd: number; monthlyBudgetUsd: number; calls: LLMCallLog[] }>('/api/ai/usage'),
  killSwitch: (on: boolean) => apiFetch<{ killSwitch: boolean; stoppedRuns: number }>('/api/ai/kill-switch', { method: 'POST', body: JSON.stringify({ on }) }),
  audit: () => apiFetch<AuditEntry[]>('/api/ai/audit'),
  consent: (accept: boolean) => apiFetch<{ consent: boolean; provider: string }>('/api/ai/consent', { method: 'POST', body: JSON.stringify({ accept }) }),
};

// ── Application preparation ───────────────────────────────────
export interface ResumeDocView {
  name: string; email: string | null; links: string[]; summary: string | null; education: string[];
  experience: { id: string; title: string; company: string | null; dates: string; bullets: { id: string; text: string }[] }[];
  projects: { id: string; name: string; skills: string[]; bullets: { id: string; text: string }[] }[];
  skills: string[]; certifications: string[]; achievements: string[];
}
export interface ResumeChange {
  id: string; kind: string; section: string; original: string; suggested: string; reason: string; evidence: string[];
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EDITED'; editedText?: string; warnings: string[]; source: 'RULES' | 'AI';
}
export interface ResumeVersionView { id: string; label: string; jobId: string | null; usedAi: boolean; model: string | null; createdAt: string; base: ResumeDocView; changes: ResumeChange[]; rendered: ResumeDocView; aiNote?: string | null; rejectedRewrites?: { id: string; reason: string }[] }
export interface ScreeningItem { question: string; answer: string | null; source: 'PROFILE' | 'AI' | 'USER' | 'NONE'; evidence: string[]; needsUserInput: boolean; warnings: string[] }
export interface DraftView { id: string; jobId: string; resumeVersionId: string | null; coverLetter: string | null; screening: ScreeningItem[]; status: 'DRAFT' | 'APPROVED' | 'REJECTED'; approvedAt: string | null }

export const prepareAPI = {
  createVersion: (jobId: string, useAi: boolean) => apiFetch<ResumeVersionView>('/api/prepare/resume-versions', { method: 'POST', body: JSON.stringify({ jobId, useAi }) }),
  versions: (jobId?: string) => apiFetch<{ id: string; label: string; jobId: string | null; createdAt: string; changes: number; pending: number }[]>(`/api/prepare/resume-versions${jobId ? `?jobId=${encodeURIComponent(jobId)}` : ''}`),
  version: (id: string) => apiFetch<ResumeVersionView>(`/api/prepare/resume-versions/${id}`),
  setChange: (id: string, changeId: string, status: ResumeChange['status'], editedText?: string) => apiFetch<ResumeVersionView>(`/api/prepare/resume-versions/${id}/changes/${encodeURIComponent(changeId)}`, { method: 'PATCH', body: JSON.stringify({ status, editedText }) }),
  setAllPending: (id: string, status: 'APPROVED' | 'REJECTED') => apiFetch<ResumeVersionView>(`/api/prepare/resume-versions/${id}/changes`, { method: 'POST', body: JSON.stringify({ status }) }),
  async downloadPdf(id: string): Promise<void> {
    const token = tokenStorage.get();
    const r = await fetch(`${API_BASE}/api/prepare/resume-versions/${id}/pdf`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || `Download failed (${r.status})`);
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a'); a.href = url; a.download = `resume-${id.slice(0, 8)}.pdf`; a.click(); URL.revokeObjectURL(url);
  },
  drafts: (jobId: string) => apiFetch<DraftView[]>(`/api/prepare/drafts?jobId=${encodeURIComponent(jobId)}`),
  createDraft: (b: { jobId: string; resumeVersionId?: string; useAi: boolean; coverLetter: boolean; questions: string[] }) => apiFetch<{ draft: DraftView; warnings: string[] }>('/api/prepare/drafts', { method: 'POST', body: JSON.stringify(b) }),
  patchDraft: (id: string, b: { coverLetter?: string | null; answers?: { index: number; answer: string }[]; resumeVersionId?: string | null }) => apiFetch<DraftView>(`/api/prepare/drafts/${id}`, { method: 'PATCH', body: JSON.stringify(b) }),
  approve: (id: string) => apiFetch<{ draft: DraftView; application: { id: string; status: string }; applyAt: string | null; note: string }>(`/api/prepare/drafts/${id}/approve`, { method: 'POST' }),
  reject: (id: string) => apiFetch<DraftView>(`/api/prepare/drafts/${id}/reject`, { method: 'POST' }),
};

// ── Autopilot Studio ──────────────────────────────────────────
export type WorkflowNodeType = 'trigger' | 'discover' | 'match' | 'filter' | 'draft' | 'approval' | 'track' | 'notify';
export interface WorkflowGraph {
  nodes: { id: string; type: WorkflowNodeType; position: { x: number; y: number }; data: { label?: string; config: Record<string, unknown> } }[];
  edges: { id: string; source: string; target: string; sourceHandle?: string | null }[];
}
export type RunStatus = 'RUNNING' | 'PAUSED' | 'WAITING_APPROVAL' | 'DONE' | 'FAILED' | 'STOPPED' | 'REJECTED' | 'CANCELLED';
export interface Workflow {
  id: string; name: string; template: string | null; graph: WorkflowGraph; schedule: 'manual' | 'hourly' | 'daily' | 'weekly';
  enabled: boolean; lastRunAt: string | null; runs?: { status: RunStatus; createdAt: string }[];
}
export interface WorkflowRun {
  id: string; status: RunStatus; trigger: string; pendingNode: string | null; createdAt: string; finishedAt: string | null;
  log: { at: string; node: string; type: string; msg: string; attempt?: number; ms?: number }[];
  context: {
    jobs: { id: string; title: string; company: string; location: string; source: string; sourceUrl: string; postedAt: string; score?: number; missing?: string[] }[];
    drafts: { jobId: string; kind: string; text: string }[];
  };
}
export interface WorkflowTemplate { key: string; name: string; description: string; schedule: string }

export const autopilotAPI = {
  templates: () => apiFetch<WorkflowTemplate[]>('/api/autopilot/templates'),
  list: () => apiFetch<Workflow[]>('/api/autopilot/workflows'),
  create: (body: { name?: string; template?: string }) => apiFetch<Workflow>('/api/autopilot/workflows', { method: 'POST', body: JSON.stringify(body) }),
  update: (id: string, body: Partial<Pick<Workflow, 'name' | 'graph' | 'schedule' | 'enabled'>>) =>
    apiFetch<Workflow>(`/api/autopilot/workflows/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  remove: (id: string) => apiFetch<{ ok: boolean }>(`/api/autopilot/workflows/${id}`, { method: 'DELETE' }),
  run: (id: string) => apiFetch<WorkflowRun>(`/api/autopilot/workflows/${id}/run`, { method: 'POST' }),
  runs: (id: string) => apiFetch<WorkflowRun[]>(`/api/autopilot/workflows/${id}/runs`),
  approve: (runId: string) => apiFetch<WorkflowRun>(`/api/autopilot/runs/${runId}/approve`, { method: 'POST' }),
  reject: (runId: string) => apiFetch<WorkflowRun>(`/api/autopilot/runs/${runId}/reject`, { method: 'POST' }),
  control: (runId: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => apiFetch<{ id: string; status: RunStatus }>(`/api/autopilot/runs/${runId}/${action}`, { method: 'POST' }),
};

// ── Career GPS ────────────────────────────────────────────────
export interface GpsNode {
  id: string; skill: string; level: 'FOUNDATION' | 'INTERMEDIATE' | 'ADVANCED'; demand: number; listings: { id: string; title: string; company: string }[];
  prereqs: string[]; hours: number; week: number; status: 'TODO' | 'DONE'; why: string; practice: string; position: { x: number; y: number };
}
export interface GpsGraph { nodes: GpsNode[]; edges: { id: string; source: string; target: string }[]; basis: { listings: number; targetRole: string; weeklyHours: number; weeklyHoursAssumed: boolean }; truncated: number }
export interface GpsView { id: string; graph: GpsGraph; progress?: number; stale: boolean; title?: string }
export interface TrackCompare { track: string; have: string[]; missing: string[]; coverage: number; unlocks: string[] }
export const gpsAPI = {
  list: () => apiFetch<{ id: string; title: string; targetRole: string; progress: number; createdAt: string }[]>('/api/gps'),
  generate: (targetRole: string) => apiFetch<GpsView>('/api/gps/generate', { method: 'POST', body: JSON.stringify({ targetRole }) }),
  get: (id: string) => apiFetch<GpsView>(`/api/gps/${id}`),
  refresh: (id: string) => apiFetch<GpsView>(`/api/gps/${id}/refresh`, { method: 'POST' }),
  setNode: (id: string, nodeId: string, done: boolean, addToProfile = false) => apiFetch<GpsView>(`/api/gps/${id}/nodes/${encodeURIComponent(nodeId)}`, { method: 'PATCH', body: JSON.stringify({ done, addToProfile }) }),
  compare: () => apiFetch<{ tracks: TrackCompare[]; note: string }>('/api/gps/compare'),
  remove: (id: string) => apiFetch<{ ok: boolean }>(`/api/gps/${id}`, { method: 'DELETE' }),
};

// ── Assisted form filling (controlled test form) ──────────────
export interface FillAction { fieldId: string; label: string; action: string; value: string; source: string; evidence: string }
export interface PlanIssue { fieldId: string; label: string; required: boolean; reason: string }
export interface FillPlan { actions: FillAction[]; missing: PlanIssue[]; uncertain: PlanIssue[]; handoff: string[]; canReviewAndSubmit: boolean }
export const applyAPI = {
  plan: (draftId: string) => apiFetch<{ plan: FillPlan; draftStatus: string; target: string }>('/api/apply/plan', { method: 'POST', body: JSON.stringify({ draftId }) }),
  run: (draftId: string, confirmSubmit: boolean) => apiFetch<{ plan: FillPlan; result: { filled: string[]; failed: { fieldId: string; error: string }[]; submit: 'NOT_SUBMITTED' | 'CONFIRMED' | 'UNCERTAIN' }; note: string }>('/api/apply/run', { method: 'POST', body: JSON.stringify({ draftId, confirmSubmit }) }),
};

// ── Candidate digital twin + matching ─────────────────────────
export type FactSource = 'CONFIRMED' | 'RESUME' | 'GITHUB' | 'INFERRED';
interface Prov { source: FactSource; evidence: string | null }
export interface CandidateData {
  education: (Prov & { institution: string | null; degree: string | null; field: string | null; graduationYear: number | null; cgpa: number | null })[];
  experience: (Prov & { title: string; company: string | null; kind: 'INTERNSHIP' | 'JOB' | 'OTHER'; start: string | null; end: string | null; months: number | null; bullets: string[] })[];
  projects: (Prov & { name: string; description: string; skills: string[]; link: string | null })[];
  skills: (Prov & { name: string })[];
  certifications: (Prov & { text: string })[];
  achievements: (Prov & { text: string })[];
  links: { github: string | null; linkedin: string | null; portfolio: string | null };
  preferences: {
    targetRoles: string[]; tracks: { name: string; roles: string[] }[]; locations: string[]; willingToRelocate: boolean | null;
    workModes: ('REMOTE' | 'HYBRID' | 'ONSITE')[]; employmentTypes: ('FULL_TIME' | 'INTERNSHIP' | 'PART_TIME' | 'CONTRACT')[];
    workAuthorization: string[]; needsSponsorship: boolean | null; availableFrom: string | null; weeklyLearningHours: number | null; excludedCompanies: string[];
  };
}
export interface CandidateResponse { exists: boolean; profile: CandidateData; version: number; confirmedAt: string | null; sourceResumeId: string | null; missing: string[] }
export interface MatchCheck { rule: string; kind: 'MANDATORY' | 'PREFERENCE'; result: 'PASS' | 'FAIL' | 'PARTIAL' | 'UNKNOWN' | 'NOT_STATED'; detail: string }
export type EligibilityStatus = 'ELIGIBLE' | 'POTENTIALLY_ELIGIBLE' | 'INELIGIBLE' | 'INSUFFICIENT_INFORMATION';
export interface MatchDetail {
  jobId: string; score: number | null; recommendation: 'APPLY' | 'CONSIDER' | 'STRETCH' | 'SKIP' | 'REVIEW_INFO'; headline: string; nextActions: string[]; disclaimer: string;
  eligibility: { status: EligibilityStatus; checks: MatchCheck[]; blockers: string[]; unknowns: string[] };
  components: { key: string; label: string; score: number | null; weight: number; detail: string }[];
  matched: { requirement: string; evidence: string; where: string }[]; missing: string[]; uncertain: string[]; profileComplete: boolean;
}
export interface MatchRow { jobId: string; title: string; company: string; location: string; source: string; url: string; score: number | null; eligibility: EligibilityStatus; recommendation: string; headline: string }
export const candidateAPI = {
  get: () => apiFetch<CandidateResponse>('/api/candidate'),
  fromResume: (resumeId: string) => apiFetch<{ profile: CandidateData; version: number; missing: string[]; note: string }>('/api/candidate/from-resume', { method: 'POST', body: JSON.stringify({ resumeId }) }),
  save: (profile: CandidateData, confirm = false) => apiFetch<{ profile: CandidateData; version: number; confirmedAt: string | null; missing: string[] }>('/api/candidate', { method: 'PUT', body: JSON.stringify({ profile, confirm }) }),
  importLegacy: (legacy: Record<string, unknown>) => apiFetch<{ profile: CandidateData; version: number; missing: string[] }>('/api/candidate/import-legacy', { method: 'POST', body: JSON.stringify(legacy) }),
  matches: (params: Record<string, string | number | undefined> = {}) => {
    const q = new URLSearchParams(); Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== '') q.set(k, String(v)); });
    return apiFetch<{ evaluated: number; totalMatchingFilters: number; label: string; matches: MatchRow[] }>(`/api/candidate/matches?${q}`);
  },
  match: (jobId: string) => apiFetch<MatchDetail>(`/api/candidate/matches/${jobId}`),
  transferable: () => apiFetch<{ track: string; evidence: { item: string; skills: string[] }[] }[]>('/api/candidate/transferable'),
};

// ── Agent connections (Telegram, GitHub, MCP) and account data ──
export interface GithubRepo { name: string; url: string; skills: string[]; signals: string[]; filesRead: string[] }
export const connectionsAPI = {
  telegramCode: () => apiFetch<{ code: string; expiresInMinutes: number; deepLink: string | null }>('/api/telegram/link-code', { method: 'POST' }),
  telegramUnlink: () => apiFetch<{ ok: true }>('/api/telegram/link', { method: 'DELETE' }),
  github: (username: string, save: boolean) =>
    apiFetch<{ username: string; repos: GithubRepo[]; saved: boolean; skipped: string[] }>('/api/agent/github', { method: 'POST', body: JSON.stringify({ username, save }) }),
  mcpToken: () => apiFetch<{ token: string; expiresInDays: number; config: unknown }>('/api/account/mcp-token', { method: 'POST' }),
  exportData: () => apiFetch<unknown>('/api/account/export'),
  deleteAccount: () => apiFetch<{ deleted: boolean; note: string }>('/api/account', { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE' }) }),
};
