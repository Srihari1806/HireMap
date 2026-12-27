# HireMap agent-first rebuild: audit and plan

Status: **audit and plan only. Nothing has been removed.** Backup: branch `backup/pre-agent-first` (commit `f3862f1`, pushed) holds everything as it is today, including the Career Agent page. Work will continue on a new branch off it.

## 1. Architecture

```
Telegram ──webhook──▶ backend  /api/telegram/webhook ─┐
MCP client ──stdio──▶ mcp/ (TypeScript SDK) ──────────┼─▶ shared services (backend/src/services, backend/src/lib) ─▶ PostgreSQL
n8n schedules/events ──HTTP (x-hiremap-secret)────────┘                                                              (Prisma)
Minimal website ──────▶ backend /api (onboarding, connections, export/delete)
```

- **One implementation of every capability.** Telegram handlers, MCP tools and n8n steps all call the same functions that already exist (`analyzeJob`, `loadProfile`, `fitScore`, `mapEvidence`, `buildStrategy`, `recordOutcome`, `computeInsights`, `composeBrief`, `importJob`, `githubAnalysis`). No logic is written twice.
- **Telegram runs inside the existing backend** as a webhook route (verified with Telegram's secret-token header). No new process or host.
- **MCP server** is a separate entry point (`mcp/`) that imports the shared services. Local stdio first; it authenticates as one user with a personal access token (`HIREMAP_TOKEN`), so it can only see that user's rows. Remote HTTP is P2.
- **n8n** only schedules and routes events; it calls backend step endpoints. Existing four workflows are replaced by the four in the brief.
- **Database:** the existing PostgreSQL via Prisma. The brief says Supabase/PostgreSQL; Supabase is just hosted PostgreSQL, so the connection string is the only difference. Prisma stays (rewriting to supabase-js would duplicate working, tested code and drop ownership checks).

## 2. KEEP (working, tested, reused as is)

| Area | Where | Why |
|---|---|---|
| Opportunity ingestion, dedupe, expiry | `ingestion/*`, `routes/radar.ts` | Greenhouse/Lever adapters, 20+ tests |
| Candidate profile + provenance + merge | `lib/candidate.ts`, `routes/candidate.ts` | This is the professional memory core |
| Eligibility, fit score, evidence map, strategy | `lib/eligibility.ts`, `fit.ts`, `evidenceMap.ts` | Evaluated; backs `analyze_job` |
| Job import (text/URL, SSRF guard), JD extraction | `services/agent.ts`, `lib/safeFetch.ts`, `lib/jdExtract.ts` | Backs `analyze_job` and `/analyze` |
| GitHub analysis | `lib/github.ts` | Extended (section 4), not replaced |
| Insights, brief composer | `lib/insights.ts`, `lib/brief.ts` | Backs workflows 3 and 4 |
| BYOK LLM layer, consent, budgets, redaction | `services/prepare.ts`, `services/crypto.ts`, `routes/ai.ts` | Provider-independent; Gemini is a provider entry |
| Resume parse (PDF/DOCX), versions, PDF export, tailoring | `lib/docx.ts`, `lib/pdf.ts`, `lib/tailor.ts`, `routes/resume.ts` | Backs `/resume` and `tailor_application` |
| Autopilot engine, approval gates, run history | `services/autopilot.ts` | Becomes the workflow execution log |
| Auth (Firebase to JWT), rate limits, error handler | `routes/auth.ts`, `middleware/*` | Reused for the website and token issuing |
| Cron endpoint, deployment config, test and smoke scripts | `routes/cron.ts`, `render.yaml`, `scripts/*` | Unchanged |
| Tests | `eval/*`, `ingestion/*.test.ts`, `integration/*` | Kept and extended |

## 3. REFACTOR

| Item | Change |
|---|---|
| `routes/agent.ts`, `services/n8n.ts` | Step endpoints stay; the four webhook names change to the new workflows. |
| `services/agent.ts` | Split pure functions out so MCP/Telegram call them without Express types. |
| Provenance (`CONFIRMED/RESUME/GITHUB/INFERRED`) | Map to the brief's four states: **verified** (CONFIRMED with an evidence reference, or GitHub-read), **self-reported** (CONFIRMED/RESUME without evidence), **inferred** (INFERRED, never used), **missing** (reported by `missingFields`). Add `evidenceRefs` (URL, uploaded document, user note) per item. |
| `User.telegramChatId` | Becomes a verified link: one-time code sent from the website, confirmed by `/start <code>` in Telegram. |
| `AISettings`, `CandidateProfile` pages | Folded into the new Settings page. |
| `Workflow`/`WorkflowRun` | Used as the "workflow execution log" entity. |
| Docs | `ARCHITECTURE.md`, `AGENT_WORKFLOWS.md`, `API_CONTRACTS.md` rewritten for the new shape. |

## 4. New work (gaps against the brief)

| Brief item | Status today | To build |
|---|---|---|
| ProjectEvidence entity | GitHub projects live inside the profile JSON | New table (repo URL, files read, features, technologies, commit), read from repository contents: file tree, manifests, entry points, tests, plus README. Not README-only. |
| Salary expectations | missing | Add to preferences. |
| Recruitment events, interviews | missing | New tables `RecruitmentEvent`, `Interview`. |
| MCP server (7 tools) | missing | `mcp/` with Zod-validated tools; `update_application` requires an explicit `confirm` flag when a change is consequential (status to REJECTED/OFFER/WITHDRAWN, or overwriting notes). |
| Telegram bot | only brief delivery planned | Webhook handler, 10 commands, natural-language routing, inline buttons, approval before anything external. |
| Gmail intelligence | missing | Gmail API with the `gmail.readonly` scope, recruitment-label filter, classifier (rule-based first, LLM for the uncertain), confirmation via Telegram. **Needs a Google Cloud OAuth client from you.** |
| Evaluation | 20 synthetic JDs, deterministic path | Add your real profile, email-classification set, three prompt-injection suites (job text, README, email), latency, tokens, cost. LLM numbers need a provider key. |

All schema changes are **additive** migrations (new tables and nullable columns). No existing column or table is dropped or altered.

## 5. REMOVE (needs your approval; every file is recoverable from the backup branch)

**Frontend pages (14), replaced by a landing page and one Settings page:**
`Community`, `CollegeHub`, `Progress`, `CareerMap`, `StudentDashboard`, `JobHub`, `JobDetail`, `JobRoadmap`, `Stubs` (mock "sample" pages); `CommandCenter`, `Radar`, `Applications`, `ApplicationWorkspace`, `AutopilotStudio`, `CareerGPS`, `MarketIntelligence`, `ResumeStudio`, `IngestionAdmin`, `CareerAgent`, old `Profile`, old `Resume`, old `Home` (animated landing), `Onboarding` (rewritten), `DashboardLayout` navigation, `SkillRadar`.
Kept: `Auth`, `AISettings`, `CandidateProfile` (as the base of Settings), `FeedbackButton`, `lib/auth.tsx`, `lib/api-client.ts`, `lib/toast.tsx`.

**Frontend dependencies:** `framer-motion`, `recharts`, `@xyflow/react`, `zustand`, `class-variance-authority`, `@radix-ui/react-slot` (confirm each is unused after the page removal before dropping it).

**Backend:** `redis` (nothing imports it), `bcryptjs` and `@anthropic-ai/sdk` (verify unused first). Routes whose only consumer was a removed page (community, colleges, market, gps, command-center) are unmounted but their code and tables stay until you say otherwise.

**Database:** nothing is dropped. `College`, `Post`, `Comment`, `Roadmap` tables become unused; dropping them is a destructive migration. I will list them with row counts and ask before any `DROP`.

**Not touched:** user data, credentials, `.env` files, existing integrations.

## 6. Build order (P0 first, as specified)

1. **P0a** Shared-service split, evidence references, ProjectEvidence from repository contents, salary, migrations, tests.
2. **P0b** MCP server: `get_profile`, `get_project_evidence`, `analyze_job`, `tailor_application`, `prepare_interview`, `get_application_history`, `update_application`; stdio; tested against the SDK's in-memory client; prompt-injection tests.
3. **P0c** Telegram bot: webhook, linking, commands, buttons, approvals. Tested with simulated Telegram updates; **a real bot needs your token**.
4. **P0d** Minimal website (landing, Settings: resume upload, GitHub, Telegram link, preferences, export/delete).
5. **P1** Application tracking tools, Gmail intelligence, daily brief workflow.
6. **P2** Outcome analysis, more sources, remote MCP.
7. Evaluation run and documentation after each phase.

## 7. What I need from you (none of it blocks P0a/P0b)

- Approval of section 5.
- **Telegram bot token** (from @BotFather) to run the bot for real; until then it is tested with simulated updates only.
- **Gemini (or other) API key** for LLM steps and for the token/cost/latency numbers. Without it those numbers stay "not measured".
- **Google Cloud OAuth client** for Gmail (P1).
- Your real profile data (resume PDF, GitHub username) for the evaluation, entered by you in your own account.
- Decision on PR #1: merge it as the baseline, or close it and open the new branch as the single PR.

## 8. Honest limits

- Windows blocks Node on this machine, so everything runs and is tested in WSL; the Telegram, Gmail and n8n integrations can only be proven against real services once you supply credentials.
- Fit scores are explainable estimates, never shortlist probabilities.
- Outcome analysis will say "not enough data" below 10 resolved applications.
