# HireMap OS — Master Plan

Status: living document. Written after auditing the repository on 2026-12-24.
Companion: [DEVELOPMENT_LEDGER.md](DEVELOPMENT_LEDGER.md) records what was actually done and verified.

## 1. Product scope

HireMap becomes a candidate-first career agent: **Discover → Evaluate → Match → Prepare → Review → Apply → Track → Learn → Repeat.**
Hard rules: no invented vacancies/stats/skills, deterministic logic for eligibility/ranking, LLMs only for semantic work (validated with Zod), external content is untrusted, no submission or outreach without explicit user approval, BYOK for LLMs, the product must work without an AI key.

## 2. Existing architecture (as audited)

| Layer | What exists |
|---|---|
| Frontend | React 19 + Vite + TS + Tailwind 4, React Router, `@xyflow/react`, Firebase Auth + Firestore (profiles). Deployed to Vercel. |
| Backend | Express 5 + TS (ESM), Prisma 5 / PostgreSQL, JWT issued after Firebase ID-token exchange. |
| Auth | `POST /api/auth/register\|login` verifies a Firebase ID token against Google's public x509 certs (RS256, aud/iss checked) and issues a 7-day HireMap JWT. `authenticate` middleware derives `req.user` server-side. |
| AI | `services/llm.ts` (openai/anthropic/gemini/groq/openrouter/local), AES-256-GCM key storage (`services/crypto.ts`), budget, cache, kill switch. |
| Autopilot | `services/autopilot.ts`: Workflow/WorkflowRun tables, 5-minute cron tick, approval gate, templates, audit log. Has a unit test. |
| Data | Jobs seeded from 2 fake rows at every boot; frontend ships `jobData.ts` (KIIT T&P CSV) and `mockData.ts`. Profiles live in Firestore. |

## 3. Audit findings

### P0 (fixed in this pass unless noted)
1. **Frontend hardcoded owner identity** — `auth.tsx` mapped `sriharibeesetti@gmail.com` to `srihari_owner` and auto-wrote `DEMO_PROFILE` into Firestore. → removed.
2. **Resume files publicly served** — `app.use('/uploads', express.static(...))`, predictable-ish names, extension-only validation. → static route removed, private storage dir, magic-byte validation, random names, authenticated download, delete.
3. **Random ATS score** — `Math.floor(Math.random()*30)+60` in `routes/resume.ts`. → deterministic keyword-coverage scorer over extracted resume text; returns "unavailable" when there is no extracted text.
4. **Fabricated roadmap/skill-gap** — placeholder `matchScore: 60`, "Relevant Skill 1", no-op task toggle. → derived from real job requirements and the user's skills; task toggle persists.
5. **Fabricated resume enhance / cover letter** (`[Enhanced] …`, `[Your Name]`). → now return 501 until a BYOK provider path exists (Sprint 4) rather than pretending.
6. **Destructive deploys** — `prisma db push --accept-data-loss` in `railway.toml` and `render.yaml`. → `prisma migrate deploy`.
7. **Empty initial migration** — `20240101000000_init/migration.sql` is 0 bytes; production was built by `db push`. → baseline regenerated from the pre-autopilot schema; existing databases must be baselined (see ledger runbook).
8. **Fake jobs seeded on every boot** with `verified: true`. → boot seeding removed; demo seed is explicit (`npm run seed:demo`), tagged `source = DEMO`, and hidden from the API unless `ALLOW_DEMO_DATA=true`.
9. **Mass assignment** in `POST /api/admin/jobs` (`...(data as any)`). → Zod whitelist.
10. **Unvalidated application status** (`PATCH /jobs/:id/status` accepts any string, no job existence check). → enum + 404.
11. **Random stats in frontend** (`jobData.ts` openings/applicants/shortlist/rounds; `mockData.ts` heatmap; `Onboarding.tsx` fake LeetCode/GitHub numbers). → removed; fields become `null`/hidden.
12. **Unsupported landing-page claims** (28,400+ students, GPT-4, 40+ templates, 180+ colleges). → removed/reworded.
13. **Build artefacts and logs tracked in git** (`backend/dist`, `*.txt` tsc logs). → `.gitignore`d (untracking is left to the owner: `git rm -r --cached`).

### P0 — not done here (needs owner action or a later sprint)
- **Firebase Admin SDK**: current verification uses Google's published certs, which is what the Admin SDK does internally for ID tokens; the Admin SDK adds revocation checks, which need a service-account credential I do not have. Decision recorded in the ledger. 
- **Firestore → PostgreSQL migration of profiles** — needs a service account to read Firestore. The plan is a one-off, idempotent, non-destructive script (`scripts/migrate-firestore-profiles.ts`) that only inserts missing rows. Frontend profile reads still go to Firestore until Sprint 3.
- **Secrets hygiene**: `backend/.env` is git-ignored (verified), but the repo's `frontend/src/lib/firebase.ts` embeds a Firebase web config as fallback. Firebase web keys are public by design; kept, but should move to env-only.

### P1
Job ingestion (Greenhouse/Lever adapters, registry, dedup, freshness), candidate digital twin, eligibility firewall, evidence-backed matching, real ATS Lab, Resume Studio with diff + PDF export.

### P2
Playwright assisted form filling, Career GPS graph + Multiverse, Market Intelligence, analytics events, node-based workflow editor.

## 4. Reusable modules
- `services/crypto.ts`, `services/llm.ts`, `routes/ai.ts` (BYOK foundation — extend, don't rewrite).
- `services/autopilot.ts` + `routes/autopilot.ts` (persistent runs, approval gate, kill switch, scheduler tick).
- `AutopilotStudio.tsx`, `AISettings.tsx`, `JobHub.tsx`, `CareerMap.tsx`, `Resume.tsx`, `DashboardLayout.tsx`, design tokens in `index.css`.

## 5. Database changes

Done in this pass (see ledger): `Resume` gets `storageKey`, `mimeType`, `sizeBytes`, `sha256`, `extractedText`; `Application.status` stays a string but is validated at the API; `Job` gains `@@index`es. Everything additive.

Planned (additive migrations, one per sprint): `Company`, `JobSource`, `IngestionRun`, `JobRequirement`, `CandidateProfile`/`Preference`, `SkillEvidence`, `JobMatch`, `ResumeVersion`, `ApplicationDraft`, `ApplicationEvent`, `Approval`, `AgentRun`/`AgentStep` (extend existing `Workflow*`), `RoadmapNode`/`RoadmapProgress`, `LearningResource`, `Notification`. Existing `Job` is extended rather than replaced; unique `(source, externalId)` and `canonicalUrl` prevent duplicate listings; `Application @@unique([userId, jobId])` prevents duplicate applications.

## 6. API contracts (current, post-P0)

Auth: `Authorization: Bearer <HireMap JWT>`, obtained from `POST /api/auth/login { idToken }`. User identity is **only** derived from the token.

| Route | Notes |
|---|---|
| `POST /api/resume/upload` (multipart `resume`) | PDF/DOCX ≤ 5 MB, magic-byte checked, stored privately, text extracted |
| `GET /api/resume/:id/file` | owner only, `Content-Disposition: attachment` |
| `DELETE /api/resume/:id` | owner only, removes file and row |
| `POST /api/resume/ats-check { resumeId, jobId? \| keywords? }` | deterministic; labelled "HireMap estimate" |
| `PATCH /api/jobs/:id/status { status, notes? }` | enum-validated |
| `POST /api/roadmap/skill-gap { jobId? \| targetRole }` | derived from stored jobs |

Full API documentation is produced in Sprint 6 (`docs/API.md`).

## 7. Testing plan
Backend uses the built-in `node:test` runner (no new dependencies). Pure logic is isolated in `src/lib/*` so it can be tested without a DB: ATS scoring, status validation, file-signature validation (done). Next: normalizer, deduplicator, eligibility rules, workflow state machine, budget enforcement. Integration tests need a throwaway Postgres (docker-compose service `postgres` is already defined). Agent evaluation fixtures live in `backend/evals/` and report measured pass/fail counts only.

## 8. Acceptance criteria
The 17-point MVP checklist from the product brief. Current honest status is tracked in the ledger; as of this pass **items 1, 2 (storage + extraction), 13 (status tracking, partially), 14 (gap derivation), 16–17 (existing autopilot)** have working foundations; the rest are not done.

## 9. Sprint sequence
S1 Foundation & security (this pass) → S2 Opportunity Radar → S3 Candidate twin + matching + ATS Lab → S4 BYOK + Resume Studio → S5 Autopilot execution + Career GPS → S6 Production readiness.
