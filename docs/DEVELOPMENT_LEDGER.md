# Development Ledger

Honest record of what was done, verified, and left. Newest entry first.

## 2026-12-26 — Sprint 3 (candidate intelligence) and earlier leftovers

### Completed
| Area | Change | Files |
|---|---|---|
| Candidate digital twin | Zod-validated profile; every fact has `source` (CONFIRMED / RESUME / INFERRED) and evidence; education, experience (dated, months), projects, skills, certifications, achievements, links, preferences (tracks, relocation, work authorization, sponsorship, exclusions) | `backend/src/lib/candidate.ts` |
| Resume parser | Deterministic section splitter and extractor: degree, graduation year, CGPA, dated experience, internships, projects, skills with source line. No AI call. Re-parse merges without overwriting confirmed facts | `lib/candidate.ts` (`parseResume`, `mergeParsed`) |
| Eligibility firewall | Graduation year, experience (fail only if over a year short), degree level, work authorization/sponsorship (fixed patterns), location (mandatory only if candidate refuses to relocate). Statuses ELIGIBLE / POTENTIALLY_ELIGIBLE / INELIGIBLE / INSUFFICIENT_INFORMATION. Confirmed facts beat resume facts | `lib/eligibility.ts` |
| Match engine | Weighted, configurable, every component explained; unknown components dropped and weights renormalised; no score when posting has no readable skills; INFERRED facts never count; ineligible jobs rank below eligible ones; matched requirements carry evidence | `lib/match.ts`, `lib/skills.ts` |
| Portfolio evidence | Which career tracks each project/experience supports (overlap only) | `lib/match.ts` (`transferable`) |
| ATS | Alias-aware keyword match, evidence line per matched keyword, formatting checks; result stored per job (`ATSCheck.jobId`) | `lib/ats.ts`, `routes/resume.ts` |
| API | `/api/candidate` (get, from-resume, put/confirm, import-legacy, matches, matches/:jobId, transferable). Manual jobs visible only to their creator | `routes/candidate.ts`, `index.ts` |
| Consent leftover | Removed the LLM call that sent the user's bio to a provider in `evaluateFit`; fit is now deterministic. Removed mocked radar values from intelligence stats | `services/intelligenceService.ts`, `routes/intelligence.ts` |
| Firestore leftover | Instead of a service-account script, a per-user one-time "Import from earlier profile" sends the user's own old profile to `/import-legacy` (non-destructive, merges, never overwrites confirmed facts) | `routes/candidate.ts`, `pages/CandidateProfile.tsx` |
| Sprint 2 leftovers | Saved searches and company watchlist in the Radar UI; deep link `/jobs?job=<id>`; admin registry and run-history page `/admin/ingestion`; "Ranked for me" mode | `pages/Radar.tsx`, `pages/IngestionAdmin.tsx` |
| UI | Candidate Profile page: upload, rebuild, edit, per-item source badges and evidence, confirm; match panel in the job detail (checks, evidence, gaps, uncertainty, score breakdown, disclaimer) | `pages/CandidateProfile.tsx`, `pages/Radar.tsx` |
| Schema | `CandidateProfile` table; `ATSCheck.jobId`; additive migration `20261226000000_candidate_profile` (no DROP) | `prisma/schema.prisma` |
| DOCX | Text extraction for uploaded DOCX (previously stored but unreadable) | `lib/docx.ts`, `routes/resume.ts` |
| Tests | 48 new evaluation tests (see `docs/EVALUATION_REPORT.md`) | `src/eval/*` |

### Verification
- Backend tests **75/75** pass. Frontend `tsc -b` 0 errors.
- Not verified: Prisma-backed code (routes, runner, store), the migrations, and any page in a browser. `vite build` fails here with a filesystem EPERM from this environment, not a code error. TypeScript's remaining backend errors are all "missing Prisma client property", caused by the stale generated client.

### Still open
1. Run locally: `npx prisma generate`, `npm test`, `npm run build`, apply migrations, then seed the registry from `/admin/ingestion`.
2. Parser accuracy on real resumes is unknown. DOCX text is now read with a small dependency-free zip reader (5 MB inflate cap); tested only on hand-built archives, not on files from Word/Google Docs.
3. `/jobs/:id` still shows the old record page; live details open in the Radar side panel. `Resume`, `StudentDashboard`, `Progress`, `CollegeHub`, `Community`, `JobRoadmap`, `CareerMap` and the chatbot still show fixtures behind the sample-data banner.
4. Firebase Admin SDK not adopted (needs a service-account key).
5. `match` evaluates only the newest 400 listings per request.
6. No match caching or `JobMatch` table: results are computed on request. Fine at this size; revisit when Autopilot needs history.
7. The skill vocabulary is ~110 terms; matching is exact on canonical names plus a small alias list.

## 2026-12-25 — Sprint 2 (Opportunity Radar), part 1

### Completed
| Area | Change | Files |
|---|---|---|
| Source adapters | Greenhouse and Lever behind one `SourceAdapter` interface; Zod-validated; malformed postings skipped, not fatal; Lever pagination with a page cap | `backend/src/ingestion/adapters/*`, `types.ts` |
| Fetching | Per-host rate limiting, 20s timeout, retry with exponential backoff and `Retry-After`; 4xx (non-429) not retried | `ingestion/http.ts` |
| Normalizer | HTML to inert plain text (handles Greenhouse double escaping); canonical URLs; employment type, seniority, role family, work mode, experience years, explicit graduation years, degree, required vs preferred skills from a fixed vocabulary under requirement headings. Everything not stated stays `null`/`[]` | `ingestion/normalize.ts` |
| Dedupe and sync | Batch dedupe; idempotent per-company sync; update only on content-hash change; reactivation; **expiry only after a complete, non-empty fetch and a 24h grace**; cross-source URL clash counted as a duplicate | `ingestion/dedupe.ts`, `sync.ts` |
| Registry | 25 companies, each board verified live | `ingestion/registry.ts` |
| Persistence | `Company`, `IngestionRun`, `SavedSearch`, `WatchedCompany`; `Job` extended (company link, canonical/apply URL, work mode, experience, graduation years, status, first seen, last verified, hashes); unique `(source, externalId)` and `canonicalUrl` | `prisma/schema.prisma`, migration `20261225000000_opportunity_radar` (additive, no DROP) |
| Scheduling | Hourly cron; each company syncs after its own interval (12h); failing boards back off 4x and are flagged after 5 consecutive failures; per-process lock | `ingestion/runner.ts`, `src/index.ts` |
| API | Jobs filters (company, role family, type, work mode, skills, grad year, max experience, freshness); facets with coverage statement; companies; saved searches; watchlist; manual import (private, UNVERIFIED); admin seed/sync/runs | `routes/jobs.ts`, `routes/radar.ts` |
| UI | New **Opportunity Radar** page on live data: filters, search, detail panel with original-posting link, source and last-verified, loading/empty/error+retry, pagination, manual add, save. The KIIT sheet moved to **Placement Records** | `frontend/src/pages/Radar.tsx`, `lib/api-client.ts`, `App.tsx`, `DashboardLayout.tsx` |
| Research | License/maintenance check of all 17 repos; decisions documented | `docs/OPEN_SOURCE_INTEGRATION.md`, `THIRD_PARTY_NOTICES.md` |

### Verification
- Backend tests: **27 pass, 0 fail** (15 new ingestion tests: URL canonicalization incl. a `gh_jid` regression, HTML handling, injection text inert, classification nulls, skill sections, dedupe, idempotent sync, expiry/reactivation, grace window, failed/empty fetch never expires, cross-source duplicates, Greenhouse retry/404, Lever pagination, no invented fields).
- **Live run against the real APIs** (no database): 25 companies, 6,245 listings, 0 parse failures, all canonical URLs distinct.
- Frontend `tsc -b`: 0 errors. Not run: `vite build`, any browser check.
- **Not verified:** the Prisma store, runner, routes and migration have never run against a database. TypeScript reports 40-odd errors in those files, all of the form "property does not exist on PrismaClient/Job", because the client could not be regenerated (spawn EPERM, see Sprint 1 blocker 1). Treat them as unproven until `npx prisma generate && npx tsc --noEmit` passes locally.

### Blockers and decisions
1. After `prisma migrate deploy`, call `POST /api/radar/admin/seed` then `POST /api/radar/admin/sync/:id` (needs an ADMIN user) or wait for the hourly tick. Nothing is seeded automatically.
2. Fields like `locations` on Company are empty on purpose; they are derived data, not guessed.
3. FreeHire dataset/API terms not read, so none of its data is used. Ashby and Workday adapters not built.
4. Listings are matched to skills by a fixed ~110-term vocabulary; this under-counts and is shown as such in the UI.
5. `JobRoadmap`, `/jobs/:id/roadmap` and the removed sidebar "Roadmaps" link still point at fixtures; Career GPS replaces them in Sprint 5.
6. The new brief's Node ≥ 22 requirement for `ai`/`pg-boss` conflicts with `render.yaml` (Node 20.10.0).
7. Sprint 2 not finished: no Job detail page on live data (side panel only), no UI for saved searches/watchlist, no integration test against Postgres, no per-source run-history screen.

## 2026-12-24 — Sprint 1 (Foundation & security), part 1

### Completed
| Area | Change | Files |
|---|---|---|
| Plan | Master plan with audit findings and priorities | `docs/HIREMAP_MASTER_PLAN.md` |
| Identity | Removed hardcoded owner email → fixed UID mapping and the auto-written demo profile; the frontend now uses the Firebase UID only | `frontend/src/lib/auth.tsx`, `lib/profileStore.ts` (removed `DEMO_PROFILE`), `layouts/DashboardLayout.tsx`, `pages/Profile.tsx` |
| Resume privacy | Removed public `/uploads` static route; memory upload ≤ 5 MB; PDF/DOCX validated by **content signature**; random server-side names under `PRIVATE_STORAGE_DIR/resumes/<userId>/`; path-traversal guard; owner-only download and delete; 10 resumes/user | `backend/src/routes/resume.ts`, `services/resumeStorage.ts`, `lib/fileSignature.ts`, `src/index.ts` |
| ATS | `Math.random()` score replaced by a deterministic keyword/structure scorer. Without job keywords it returns `overall: null` instead of a number. Response carries a disclaimer that it is not an employer ATS score | `backend/src/lib/ats.ts`, `routes/resume.ts` |
| Fake AI output | `enhance-section` / `cover-letter` placeholders now return **501** | `routes/resume.ts` |
| Roadmaps | Skill gap derived from stored listings and the user's skills; no fabricated skills or 60% score; task completion persists and recomputes progress; generation refuses (422) when there is no data | `backend/src/routes/roadmap.ts`, `lib/roadmapBuilder.ts` |
| Jobs API | Status enum validated, job existence checked, `appliedAt` set on APPLIED; demo rows hidden unless `ALLOW_DEMO_DATA=true` | `routes/jobs.ts`, `lib/applicationStatus.ts` |
| Admin API | Zod whitelist replaces `...(req.body as any)`; admin-added jobs start `verified:false` | `routes/admin.ts` |
| Migrations | Baseline regenerated from the pre-autopilot schema (9 tables); new additive migration for resume storage columns and indexes | `prisma/migrations/20240101000000_init`, `20261224000000_private_resumes_indexes` |
| Deploy | `prisma db push --accept-data-loss` → `prisma migrate deploy` | `railway.toml`, `render.yaml` |
| Seeding | Boot-time seeding of fake jobs removed; explicit `npm run seed:demo` tags rows `DEMO` | `utils/seed.ts`, `src/index.ts`, `package.json` |
| Frontend data integrity | Removed random openings/applicants/shortlist/interview rounds, the invented FEATURED_JOBS (Razorpay/Zepto/CRED with made-up numbers), role-inferred "skills", hardcoded personal skill set used for match %, fake source URL and deadlines; `JobDetail` rewritten to show only record fields; JobHub no longer shows match %, AI analysis or "KIIT T&P Verified" | `lib/jobData.ts`, `pages/JobDetail.tsx`, `pages/JobHub.tsx` |
| Frontend fakes | Heatmap randomness, onboarding fake LeetCode/GitHub numbers and simulated sync delay removed; banner on routes that still use fixtures | `lib/mockData.ts`, `pages/Onboarding.tsx`, `layouts/DashboardLayout.tsx` |
| Landing claims | Removed "28,400+ students", 340 companies, 92,000 matches, 180+ colleges, GPT-4, 40+ templates | `pages/Home.tsx`, `pages/Auth.tsx`, `pages/Resume.tsx` |
| Docs/config | `backend/.env.example`, `.gitignore` additions (dist, logs, storage, uploads, *.txt) | `backend/` |

### Verification (what was actually run)
- `tsc` backend: only 10 errors, all in `routes/resume.ts`, all caused by the Prisma client not being regenerated (see blocker). No errors elsewhere.
- Backend tests: `node --test --test-isolation=none dist/lib/p0.test.js dist/services/autopilot.test.js` → **12 passed, 0 failed** (7 new: file signatures, ATS determinism/different-jobs/boundaries/no-fabricated-score, roadmap builder + persistence logic, status enum; 5 pre-existing).
- Frontend: `tsc -b` → 0 errors. `vite build` was **not run** (see blocker).
- Migrations: SQL generated with `prisma migrate diff`; **not applied to any database**. No Postgres was available.
- Not exercised at runtime: any HTTP route, upload, PDF extraction, auth exchange, or UI. There are no integration tests yet.

### Blockers and risks
1. **Node child processes fail here (`spawn EPERM`)**, so `prisma generate`, `vite build` and any spawn-based tooling cannot run in this environment. Run `cd backend && npx prisma generate` locally (the `postinstall` hook does this on `npm install`); the 10 `resume.ts` errors disappear then. Please run `npm test` and `npm run build` in both packages before trusting this change.
2. **Existing production database must be baselined, not re-initialised.** It was created by `db push`. Run once against production: `npx prisma migrate resolve --applied 20240101000000_init` and `--applied 20261129000000_autopilot`, then `npx prisma migrate deploy` applies `20261224000000_private_resumes_indexes`. If the live schema drifted from the committed one, check with `prisma migrate diff --from-schema-datasource --to-schema-datamodel` first.
3. **Already-uploaded resumes** live in `backend/uploads` with no `storageKey`; they are no longer served and cannot be downloaded through the new route. A one-off move script is needed if any matter. On Render/Railway the old ephemeral disk was probably lost anyway.
4. **Set `PRIVATE_STORAGE_DIR` to a persistent volume** in production; the default `./storage` is lost on redeploy on most PaaS.
5. **Firebase Admin SDK not adopted.** The existing verification (Google x509 certs, RS256, aud/iss/sub checks) is the same check the Admin SDK does for ID tokens. The SDK would add revocation checks but needs a service-account secret I don't have. `FIREBASE_PROJECT_ID` defaults to `hiremap-5b45c`; set it explicitly.
6. **Frontend is still Firestore-backed for profiles**, and Firestore security rules were not reviewed (they are not in the repo). The Firestore→Postgres migration is not written.
7. **Still presenting fixtures as data** (flagged by a banner, not fixed): `StudentDashboard`, `Progress`, `Resume`, `CollegeHub`, `Community`, `JobRoadmap`, `CareerMap` salary/skill-gap constants, and the `Chatbot` canned replies.
8. **`intelligenceService.evaluateFit`** still blends a heuristic "seniority" term and an LLM score into one number, and passes the user's bio to the provider without a consent step. It is replaced in Sprint 3; do not surface it in new UI.
9. Tracked build artefacts (`backend/dist`, `backend/*.txt`) are now ignored but still tracked; untrack with `git rm -r --cached backend/dist backend/*.txt`. I did not touch git history or index.

### Decisions
- **No new dependencies.** PDF text via the existing `pdf-parse`; DOCX text extraction deferred (needs a zip reader) and reported as `extraction.status: "unavailable"`.
- **Return 501 rather than fake output** for features whose real implementation needs the BYOK generation path.
- **KIIT T&P sheet kept** as a labelled historical record set, not as live vacancies. It is real data supplied by the owner; the generated fields were the problem.
- **Demo fixtures** use `source = DEMO` and `*.invalid` URLs, so they can never be mistaken for real listings.
- **Match score is `null`, not 0**, wherever it cannot be computed.

## Remaining — in priority order
1. Sprint 2: company registry, Greenhouse/Lever adapters, normalizer, dedupe, scheduler, Opportunity Radar on the live API.
2. Sprint 3: candidate profile in Postgres with evidence, eligibility firewall, explainable match, ATS Lab UI.
3. Sprint 4: BYOK generation path (reuse `services/llm.ts`), Resume Studio with diff/approval and real PDF output.
4. Sprint 5: workflow tools + Playwright assisted fill against a controlled form, Career GPS graph.
5. Sprint 6: integration tests against a throwaway Postgres, agent eval fixtures, API docs, case study, demo script.

---

## Sprint 4 — BYOK and application preparation

**Status:** code written; backend type-check, 97 backend tests and frontend `tsc -b` pass. **Not run:** any Prisma-backed route (stale client in this environment), the new migration against a database, any page in a browser, a real provider call, a PDF in a real viewer.

### Done
- **Policy gate in `services/llm.ts`** (`gate`, pure and tested): kill switch, provider/model/key present, **consent required whenever a call carries resume/profile text and is tied to the current provider**, daily call limit (non-cached calls), monthly budget (cache hits are free), per-task call cap (`TaskBudget`).
- **Structured output:** `completeStructured` validates with Zod, feeds the error back for one repair attempt, then fails with a 502 and changes nothing (`parseStructured`).
- **Secret redaction** (`redact`) on provider error text before it is logged.
- **Consent endpoint** `POST /api/ai/consent`; consent is withdrawn automatically when provider or key changes; granting and withdrawing are audited.
- **`lib/tailor.ts`**: base document built from confirmed/resume facts only (never inferred). Deterministic proposals (reorder skills, projects, bullets; a summary from facts). Optional AI rewrites are **machine-checked** (`verifyRewrite`): new numbers, new vocabulary skills, new proper names or large growth reject the rewrite. Rendering applies **approved or edited changes only**.
- **`lib/screening.ts`**: factual questions (graduation year, CGPA, work authorization by named country, sponsorship, relocation, links, availability) are answered from the profile; unknown stays `needsUserInput`. AI answers must cite fact ids and pass the same check or are discarded. Job text is fenced as untrusted data.
- **`lib/pdf.ts`**: dependency-free text PDF writer (A4, Helvetica, pagination).
- **Routes `/api/prepare`**: resume versions (create, list, get, per-change approve/reject/edit, bulk, PDF, delete), drafts (create, edit, approve, reject). Ownership checked on every route. Approving requires a resume version, no undecided changes and no unanswered questions; it moves the Application to `READY_TO_APPLY` in one transaction and **submits nothing**.
- **Migration** `20261227000000_byok_prepare` (additive: AIConfig limits and consent, `ResumeVersion`, `ApplicationDraft`; no DROP).
- **Frontend:** consent checkbox and two new limits in AI settings; `ApplicationWorkspace` (`/prepare?job=<id>`) with original → suggested → reason → evidence cards, edit/approve/reject, screening answers, cover letter, PDF download, approval checklist; "Prepare application" link in the Radar detail panel.

### Decisions
- **Kept the existing provider layer** (OpenAI, Anthropic, Gemini, Groq, OpenRouter, local) instead of adding the Vercel AI SDK: it already has encryption, cache, retries, cost logging and a budget, and `ai` needs Node ≥ 22 while `render.yaml` pins 20.10. Revisit when Node moves.
- **Edits by the user are warned about, not blocked** (`warnOnEdit`): it is their résumé, but unsupported claims are flagged in red.
- **Cover letters require AI**; without a provider the UI says so rather than showing a template as if it were personal.

### Known limits
- PDF writer is Latin-1 only (other characters become `?`), single column, no embedded fonts. `pdf-parse`'s bundled pdf.js 1.10 rejects even minimal spec PDFs here, so the PDF test checks structure (header, xref offsets, startxref, page count, text) rather than a parser round trip. **Open one downloaded PDF in a real viewer before relying on it.**
- Number/skill checks use the 12-ish-hundred-term skill vocabulary and digits; a fabricated claim worded without either (e.g. "led the team") is not caught. The user review step is the backstop.
- The tailoring route sends job text plus bullets only when "Use my AI provider" is on and consent exists; no real provider has been called yet.
- DOCX export is not built (PDF only).
- Resume versions are per job; no cross-version diff view.

### Tests (22 new, `eval/prepare.test.ts`; suite total 97 pass)
Deterministic changes never add or remove content; summary never names a skill the candidate lacks; pending/rejected changes leave the original untouched; rewrite rejection (new number, skill, employer name, length); prompt injection in a job description adds nothing; structured output valid / repaired once / fails after two; gate (consent per provider, kill switch, daily limit, budget, missing key/model, cache hits free); task cap; secret redaction; profile answers vs unknowns; uncited or unsupported AI answers discarded; fence escape; PDF structure and pagination.

### To run
```
cd backend; npx prisma generate; npm test; npm run build
```
then apply the migration (`prisma migrate deploy`). The PDF download needs a persistent look in a real viewer.

---

## Sprint 5 — Autopilot and Career GPS

**Status:** code written; backend type-check clean except stale-Prisma-client errors; **121 backend tests pass** (24 new); frontend `tsc -b` clean. **Not run:** any Prisma-backed route or the engine against a database, the new migration, Playwright, any page in a browser.

### Done
- **Workflow engine** (`services/autopilot.ts`, `lib/workflow.ts`): saved queue per run; pause, resume, cancel, retry-from-failed-node; transient-only retry with backoff and attempt/ms in the log; restart recovery (`recoverRuns` at boot); in-process guard so a run cannot execute twice; scheduler no longer starts a run while one is paused.
- **Match node** now uses the candidate profile, the eligibility firewall and the evidence-backed score. **Draft node** now prepares application packages (rule-based resume version, optional fact-checked AI cover letter), idempotent, with a per-day cap. Deadline-soon count in discover. Legacy cover-letter generation from account bio removed.
- **Assisted form filling** (`lib/formfill.ts`, `routes/apply.ts`, `services/browser.ts`): plan, hand-off for CAPTCHA/password, no guessing, controlled test form generated from one field list, Playwright adapter loaded on demand, behind `ENABLE_BROWSER_AUTOMATION`.
- **Career GPS** (`lib/gps.ts`, `routes/gps.ts`, migration `20261228000000_career_gps`, page `CareerGPS.tsx` with React Flow): nodes are missing skills ranked by real listing demand, prerequisites added when the candidate lacks them, levels from prerequisite depth, weeks from weekly hours, listings shown as evidence, completion persisted, stale detection and refresh when the profile changes. Marking a node done does **not** change your skills unless you choose "add to my profile" (then it is saved as confirmed and the graph rebuilds). Track comparison with skills that unlock several tracks.
- **UI:** Career GPS page and nav entry; run controls and attempts in Autopilot Studio; form-fill preview in the Application Workspace. Old Career Map is relabelled "(sample)".

### Decisions
- **No pg-boss** (Node 22 requirement vs deploy pin; Postgres-backed runner already exists). Revisit before multi-instance.
- **No Playwright dependency added** (cannot install here); optional, loaded on demand.
- **Form filling targets only the controlled test form.** Real-site filling needs a locally run, watchable browser; not built.
- **Learning resource links omitted** rather than invented. Hours per skill are a small curated estimate table, disclosed as estimates.

### Known limits
- In-process runner (single instance). Per-node retry is not distributed.
- A node in flight finishes before a pause or cancel takes effect.
- The prerequisite and hours tables cover common skills only; others default to 20 h with no prerequisites.
- Track comparison uses curated skill lists, not market data; the GPS graph uses collected listings only.
- `roadmap` legacy week-based roadmaps and the old `CareerMap`/`JobRoadmap` pages are untouched (sample data).
- Old `Workflow` templates already saved by users keep their old draft-node config (`kind`, `max`); those still run (new fields default).

### Tests (24 new in `eval/sprint5.test.ts`)
Run state machine (allowed moves, nothing leaves a finished run, approval cannot be skipped); retry policy (transient retried with backoff, 400/402/403/423/429/502 never); daily cap; GPS (only missing skills, demand and evidence, prerequisites added and ordered, existing prerequisites skipped, weeks vs hours, completion carried, deterministic, no links, no listings means no nodes); track comparison; 13 form-filling cases (complete package, missing phone, no resume, CAPTCHA, password, sensitive fields, select mismatch, reworded question, unknown required question, optional field, cover letter placement, test-form parity, absent facts).

### To run
```
cd backend; npx prisma generate; npm test; npm run build
```
then `prisma migrate deploy` (two new migrations: `20261227000000_byok_prepare`, `20261228000000_career_gps`). To try the browser fill: `npm i playwright && npx playwright install chromium`, set `ENABLE_BROWSER_AUTOMATION=true` and `PUBLIC_API_URL`.

---

## Sprint 6 — Production readiness (partial: what could be done in this environment)

**Done:** README rewritten (removed GPT-4, 40+ templates, 1500+ resumes, local-storage login and "creator profile" claims); `ARCHITECTURE.md`, `API_CONTRACTS.md` (from the actual route list), `DEMO_SCRIPT.md`, `PRODUCT_CASE_STUDY.md`; database integration tests written (`src/integration/db.test.ts`, `npm run test:integration`; skip unless `TEST_DATABASE_URL` names a database containing "test"); Career GPS layout made to wrap on narrow screens.

**Not done (blocked here):**
- **Database integration tests have never run.** No PostgreSQL available; Docker's engine is not running and I did not start it. They also cannot type-check cleanly until `npx prisma generate`.
- **No browser verification of any page.** The only preconfigured dev server points to a Node binary that does not exist on this machine, and protected pages need a signed-in Firebase user. Responsive and usability checks were by code review only.
- **No end-to-end run** of the 17-point acceptance journey; no real provider call; no Playwright run; no PDF opened in a real viewer.
- **Not built:** Market Intelligence page, analytics events and feedback widget, primary-navigation restructure, Ashby/Workday adapters, real-employer form filling.
- Stray file: `.claude/launch.json` (repo root) was added while trying to start a preview; safe to delete.

**Acceptance criteria status** (honest): items 1–2 depend on Firebase config (untested here); 3 (profile verification) built; 4 built; 5 built (needs seeded sync); 6–7 built; 8–11 built, never run against a real provider; 12 built for the controlled test form only, never run in a browser; 13 partially (status tracking exists; outcome entry UI is the older tracker); 14–15 built; 16–17 built, never run on a database. **The MVP is code-complete for most of the journey but not verified end to end.**

### Before any deploy
1. `npx prisma generate; npm test; npm run build` in both packages.
2. Baseline production (`prisma migrate resolve --applied` for the two earlier migrations), then `migrate deploy` for the six newer ones (the last is `20261229000000_analytics_feedback`).
3. Set `PRIVATE_STORAGE_DIR`, `ENCRYPTION_KEY`, `FIREBASE_PROJECT_ID`; seed and sync the registry.
4. Run `npm run test:integration` against a throwaway database.
5. Walk the demo script once on a real account.


## Sprint 6b — Market Intelligence, analytics, Command Center, navigation

**Built (code-complete; none of it run against a database or in a browser):**
- `lib/market.ts` + `GET /api/market`: skill demand (share is of listings that state skills), role families, locations, employers, employment type, new/expired in 7 days, and a coverage block with a not-the-whole-market note. Manual and demo rows are excluded. Unknown values are counted as unknown.
- `lib/analytics.ts`, `services/analytics.ts`, `routes/analytics.ts`: first-party events (ids and short status words only; 300/hour cap), per-user metrics (time to first eligible job and first package, preparation time, correction rate, workflow success, days active) where "no data" is null rather than 0, and a feedback endpoint (10/hour). Events are emitted server-side at: resume upload, eligible match found (once), version created, change decided, package prepared and approved, outcome recorded, roadmap task done, run succeeded or failed. Client emits only `onboarding_completed` and `job_match_viewed`.
- `routes/commandCenter.ts`: one endpoint feeding the new Command Center page. It re-scores the latest 400 active listings per request (cost grows with registry size; cache if it gets slow).
- Frontend: Command Center (replaces the old fixture dashboard at `/dashboard`), Applications board (all 14 statuses grouped; marking "Applied" asks you to confirm you submitted it yourself), Resume Studio (your tailored versions, PDF download), Market Intelligence, feedback button, and the 8-item primary navigation with the older pages under "More", still labelled "(sample)". The fake "day streak" in the sidebar was removed.
- Migration `20261229000000_analytics_feedback` (additive: two tables). `prisma validate` passes.
- Tests: `eval/sprint7.test.ts` (11) — total 132 passing. Integration tests for the new tables are not written.

**Not done / caveats:**
- **Still unverified:** nothing here has touched PostgreSQL, a browser or a real account. The metrics' "preparation time" is wall-clock between creating a version and approving it, with no manual baseline, so it does not yet answer "time saved vs. by hand"; that needs a user study.
- The sidebar "Readiness score" still comes from the old profile store and is not backed by the new engine. Treat it as unverified until replaced.
- The old `StudentDashboard` page is no longer routed but its file remains.
- Product-analytics events from before this migration do not exist, so a user's early history is empty.
- Resume Studio lists versions only; creating one still starts from a listing.
- Admin-level aggregate funnel analytics are not built; metrics are per-user.


## Verification on real PostgreSQL (WSL Ubuntu, Node 22.24, PostgreSQL 14)

The author's Windows PC blocks Node from starting `node.exe`/`cmd.exe` (`spawn EPERM`; `whoami`, `hostname` and PowerShell still start), so `prisma generate` cannot run there. Everything below ran inside WSL via `backend/scripts/wsl-integration.sh` (a copy of the project, no `.env`, a throwaway `hiremap_test` database).

**Verified:**
- All 8 migrations apply cleanly, in order, to an empty database (`prisma migrate deploy`).
- With a freshly generated Prisma client, `tsc` has **zero errors**. It found three real ones that the stale client had hidden (JSON-to-`Change[]` casts in `routes/prepare.ts`); fixed with `as unknown as Change[]`.
- 132 unit and evaluation tests pass on Linux.
- 4 database integration tests pass: one application and one draft per user and job (database-enforced, `createMany skipDuplicates` is a no-op on retry); a listing cannot be stored twice for the same source and external id; run pause/cancel with owner-only access (404 for others, 409 for illegal moves); deleting a user removes their resume versions and drafts.

**Still NOT verified:** any HTTP route end to end (no server was started and no request made); Firebase sign-in and token verification; the ingestion runner against the live boards writing to the database; the autopilot runner on a schedule; a real AI provider call; Playwright; the PDF in a real viewer; any page in a browser. The integration suite covers 4 database behaviours, not the 14 route modules.

**Changes made while doing this:** removed `--test-isolation=none` from the npm test scripts (it needs a newer Node than 22 and was only a workaround for the Windows block; plain `node --test` runs on Render/Linux). On the author's Windows PC `npm test` will therefore not run; use WSL.

**Found, not fixed:** `multer` 1.4.5-lts.2 (resume upload) is flagged by npm as having known vulnerabilities fixed in 2.x. Upgrade before deploying and re-test uploads.


## Deployment preparation (nothing deployed)

- `multer` upgraded 1.x to 2.5.0 (`@types/multer` 2.3.0). `npm audit fix` (non-breaking only) cleared the other production findings: **7 vulnerabilities down to 1** (`zod` < 4.6.6, high, memory use on oversized collections; fix is a breaking major, deliberately not forced; to be scheduled). Re-verified in WSL after both changes: clean type-check, 132 tests, 4 database tests. Resume upload through HTTP is still untested.
- `render.yaml`: Node 22, `npm ci`, health check `/health`, persistent disk at `/var/data` with `PRIVATE_STORAGE_DIR`, removed the unused Redis service and `ANTHROPIC_API_KEY` (AI is bring-your-own-key), added `FIREBASE_PROJECT_ID`, `ENABLE_INGESTION`, demo/local-LLM flags off. Plan is `starter` because disks need a paid plan; the free database expires.
- New: `docs/DEPLOYMENT.md` (runbook, baseline steps, first-run checklist, rollback), `VITE_API_URL` and the browser-automation/test variables in the env examples.
- Not verified: the blueprint has not been applied to Render, and `vite build` has not run on a machine that allows it.
- The `redis` package is still in `package.json` but nothing imports it; remove it in a later cleanup.


## Free-tier deployment changes (nothing deployed)

Constraint from the author: no budget. Target: Vercel (frontend) + Neon/Supabase free PostgreSQL + Render free web service + GitHub Actions schedule.

- **Resume files moved into PostgreSQL** (`Resume.fileData`, additive migration `20261230000000_resume_file_data`). Render's free tier has no persistent disk, so on-disk files would vanish on redeploy. Upload stores the validated bytes (5 MB cap, 10 per user); download streams them from the owner's row; list and analysis queries select columns explicitly so file bytes are never loaded for them. Files already on disk (legacy `storageKey`) still download through the old path. New DB test: bytes round-trip exactly and another user's id cannot read the row.
- **`POST /api/cron/tick`** (`routes/cron.ts`): runs due ingestion and due autopilot workflows. Disabled (404) unless `CRON_SECRET` (24+ chars) is set; compared in constant time. `.github/workflows/cron.yml` calls it every 30 minutes, which also covers hosts that sleep. Not yet exercised over HTTP.
- `render.yaml`: free plan, no disk, no Render database (use an external one), `CRON_SECRET` generated. `docs/DEPLOYMENT.md` rewritten for this setup.
- **Verified in WSL (Node 22, PostgreSQL 14, 9 migrations from empty):** clean type-check, unit and evaluation tests, 5 database tests, all exit 0.
- **Not verified:** the cron endpoint and resume upload/download over real HTTP; Render, Neon and GitHub Actions behaviour (free-tier limits, `preDeployCommand` on free plans, GitHub pausing scheduled workflows after 60 days of inactivity); sleep/wake timing.
- **Known cost of free:** cold starts of 30-60 s after idle; scheduled work is best-effort (GitHub schedules can run late); free database storage is small and resume files now count against it.


## Career Intelligence Agent on n8n (backend, workflows, evaluation)

- **Design:** logic in the backend, n8n orchestrates only. See `docs/N8N_AGENT_PLAN.md` and `docs/N8N_AGENT.md`.
- **Backend (new):** `lib/github.ts`, `lib/safeFetch.ts`, `lib/jdExtract.ts`, `lib/fit.ts`, `lib/evidenceMap.ts`, `lib/insights.ts`, `lib/brief.ts`, `services/agent.ts`, `services/manualJob.ts`, `services/n8n.ts`, `routes/agent.ts`; migration `20261231000000_career_agent` (additive; 10 migrations total); `SHORTLISTED` status and `GITHUB` provenance added.
- **Workflows:** four importable files in `n8n/workflows/`, generated, then checked by `eval/n8nWorkflows.test.ts` (static only).
- **Evaluation:** 20 synthetic postings and 17 eligibility pairs in `eval/jdFixtures.ts`; measured results in `docs/N8N_AGENT.md`.
- **Verified in WSL (Node 22, PostgreSQL 14):** clean type-check, 197/197 unit and evaluation tests, 5/5 database tests, all exit 0.
- **Defect found by the evaluation:** `fit.ts` under-counted project evidence for skills that are also in the skills list (fixed). Two labels were edited after seeing results; disclosed in `docs/N8N_AGENT.md`.
- **Frontend:** `pages/CareerAgent.tsx` (route `/agent`, nav entry): analyse pasted text or URL, fit with components, evidence table, strategy, outcome form, GitHub import, brief settings. `SHORTLISTED` and `GITHUB` added to frontend types. Verified only that `tsc -b && vite build` succeeds in WSL (script `backend/scripts/wsl-frontend.sh`); the page has **not been opened or clicked through in a browser**. Outcome patterns are shown as raw JSON for now.
- **Not done / not verified:** workflows not imported into a real n8n; no live GitHub, URL import, Telegram or email test; LLM evidence step unmeasured (no key); nothing deployed or committed.

### Full verification pass (career agent)
- **HTTP smoke test** (`backend/scripts/smoke.mjs`, run by `wsl-smoke.sh`): real server, real PostgreSQL, two users, 24/24 checks: auth, direct mode, friendly 409 without a profile, SSRF refusal, import and analysis of a pasted job, ownership (another user gets 404), outcome and insights, brief settings validation, secret-protected routes (wrong secret gives 404), cron tick. Run twice: the first run had 3 failures, all in my test (wrong header name, wrong heading format, over-narrow assertion) except one real finding below.
- **Real gap found by the smoke test and fixed:** postings with a "Required skills" or "Key skills" heading yielded no required skills, so no score. Headings added in `ingestion/normalize.ts`, regression test added. The 20-posting evaluation did not catch this because its fixtures use other headings, so its recall figures overstate real-world recall.
- Final: 198 unit/evaluation tests, 5 database tests, 24 smoke checks, frontend build, all passing in WSL. Still not done: a browser click-through of `/agent`, a real n8n import, live GitHub/URL/Telegram/email, LLM step.

### Agent-first rebuild (branch feature/agent-first)
- Done and verified in WSL: provenance states + evidence refs, repo-content evidence (ProjectEvidence), shared careerTools, MCP server (7 tools), Telegram bot, account export/delete, MCP token, minimal website. 202 unit/eval + 28 database tests pass; frontend builds.
- Migrations added (additive): project_evidence, telegram_link. No table dropped.
- Removed from the frontend: 22 pages, 3 components, 4 lib files, 8 dependencies (backup branch backup/pre-agent-first).
- Open: see docs/AGENT_FIRST.md (Gmail, new n8n workflows, real-profile evaluation, real Telegram test).
