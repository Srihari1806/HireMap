import { apiFetch } from './api-client';

// ── Market intelligence ───────────────────────────────────────
export interface Counted { name: string; count: number }
export interface MarketView {
  coverage: { listings: number; active: number; expired: number; companies: number; sources: Counted[]; newestFirstSeen: string | null; lastVerified: string | null; windowDays: number; note: string };
  skills: { skill: string; listings: number; sharePct: number }[]; skillsDenominator: number;
  roles: Counted[]; rolesUnclassified: number; locations: Counted[]; remote: number; locationUnknown: number;
  employers: (Counted & { newThisWeek: number })[]; employment: Counted[]; flow: { newLast7Days: number; expiredLast7Days: number };
  truncated: boolean; roleFilter: string | null;
}
export const marketAPI = { get: (role?: string, days = 30) => apiFetch<MarketView>(`/api/market?days=${days}${role ? `&role=${encodeURIComponent(role)}` : ''}`) };

// ── Analytics and feedback ────────────────────────────────────
export interface MetricsView {
  events: number; timeToFirstEligibleJobMin: number | null; timeToFirstPackageMin: number | null; activated: boolean; activeDays: number; repeatUser: boolean;
  packagesPrepared: number; packagesApproved: number; prepToApprovalMedianMin: number | null; prepToApprovalSamples: number;
  workflow: { succeeded: number; failed: number; successRate: number | null };
  corrections: { decided: number; edited: number; rejected: number; correctionRatePct: number | null }; notes: string[];
}
export const analyticsAPI = {
  /** Fire-and-forget: analytics must never interrupt the user. */
  track: (name: 'onboarding_completed' | 'job_match_viewed', jobId?: string) => { void apiFetch('/api/analytics/events', { method: 'POST', body: JSON.stringify({ name, jobId }) }).catch(() => undefined); },
  metrics: () => apiFetch<MetricsView>('/api/analytics/metrics'),
  feedback: (page: string, message: string, rating?: number) => apiFetch<{ ok: true }>('/api/analytics/feedback', { method: 'POST', body: JSON.stringify({ page, message, rating }) }),
};

// ── Command Center ────────────────────────────────────────────
export interface CommandCenterView {
  generatedAt: string; profile: { exists: boolean; confirmed: boolean };
  opportunities: { newVerifiedLast7Days: number; matches: { evaluated: number; eligible: number; potentially: number; strong: number } | null; strongThreshold: number; scope: string };
  awaitingApproval: { packages: { draftId: string; jobId: string; title: string; company: string }[]; workflowRuns: number };
  deadlines: { jobId: string; title: string; company: string; deadline: string; status: string }[];
  pipeline: { status: string; count: number }[];
  recentRuns: { id: string; workflow: string; status: string; at: string }[];
  learning: { roadmapId: string; targetRole: string; progress: number; next: { skill: string; week: number; why: string }[] } | null;
  ai: { configured: boolean; consent: boolean; killSwitch: boolean; monthSpendUsd: number; monthlyBudgetUsd: number | null; callsToday: number; dailyCallLimit: number | null };
}
export const commandCenterAPI = { get: () => apiFetch<CommandCenterView>('/api/command-center') };

// ── Career agent (analysis, outcomes, brief) ─────────────────
export interface AgentEvidence { where: string; label: string; text: string; source: string }
export interface AgentRow { requirement: string; kind: string; evidence: AgentEvidence[]; strength: 'STRONG' | 'MODERATE' | 'WEAK' | 'NONE'; missingProof: string | null; action: string; origin: string }
export interface AgentAnalysis {
  job: { id: string; title: string; company: string; applyUrl: string | null };
  extraction: { requiredSkills: string[]; preferredSkills: string[]; responsibilities: string[]; expectedCandidateProfile: string[]; experienceMinYears: number | null; degreeRequirement: string | null; graduationYears: number[]; workMode: string | null; location: string | null; deadline: string | null; note: string };
  fit: { score: number | null; category: string | null; blocked: boolean; blockers: string[]; disclaimer: string; components: { key: string; label: string; weight: number; score: number | null; detail: string }[] };
  evidence: AgentRow[];
  strategy: {
    highlightProjects: { name: string; why: string }[]; priorityAchievements: { text: string; why: string }[]; bulletsToTailor: { bullet: string; from: string; reason: string }[];
    missingSkills: { skill: string; required: boolean }[]; interviewTopics: { topic: string; reason: string }[]; portfolio: { improvementNeeded: boolean; suggestion: string | null }; notes: string[];
  };
  ai: { used: boolean; reason?: string }; profileConfirmed: boolean;
}
export interface AgentInsights { [k: string]: unknown; note?: string }
export const agentAPI = {
  analyze: (body: { text?: string; url?: string; title?: string; company?: string; jobId?: string; ai?: boolean }) =>
    apiFetch<{ via: string; result: AgentAnalysis }>('/api/agent/workflows/opportunity-analysis', { method: 'POST', body: JSON.stringify(body) }),
  github: (username: string, save: boolean) =>
    apiFetch<{ via: string; result: { github?: { repos: number | unknown[]; proposedProjects: { name: string }[]; saved: boolean; note?: string } } }>('/api/agent/workflows/candidate-intelligence', { method: 'POST', body: JSON.stringify({ githubUsername: username, save }) }),
  outcome: (body: { jobId: string; status: string; reason?: string; interviewFeedback?: string }) =>
    apiFetch<{ via: string; result: { insights: AgentInsights } }>('/api/agent/workflows/feedback', { method: 'POST', body: JSON.stringify(body) }),
  insights: () => apiFetch<AgentInsights>('/api/agent/insights'),
  brief: () => apiFetch<{ text?: string; empty?: boolean; [k: string]: unknown }>('/api/agent/brief'),
  briefSettings: () => apiFetch<{ enabled: boolean; channel: 'TELEGRAM' | 'EMAIL' | null; telegramChatId: string | null }>('/api/agent/brief/settings'),
  saveBriefSettings: (b: { enabled: boolean; channel: 'TELEGRAM' | 'EMAIL' | null; telegramChatId?: string }) =>
    apiFetch<unknown>('/api/agent/brief/settings', { method: 'PUT', body: JSON.stringify(b) }),
  status: () => apiFetch<{ mode: 'n8n' | 'direct'; configError: string | null }>('/api/agent/status'),
};
