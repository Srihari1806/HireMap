# HireMap

A candidate-first career agent: it finds real openings from company career boards, checks whether you are eligible, explains how well you fit, prepares a truthful application package for you to review, and tracks the outcome. **It never submits an application for you.**

> Status: working MVP under active development. See [docs/DEVELOPMENT_LEDGER.md](docs/DEVELOPMENT_LEDGER.md) for what is verified and what is not, and [Known limitations](#known-limitations).

## What it does

| Step | What is real today |
|---|---|
| Discover | Hourly sync of public Greenhouse and Lever boards for a registry of 25 companies; canonical-URL dedupe; expiry detection; manual job import |
| Understand you | Resume upload (PDF; DOCX text extraction), rule-based parsing, a candidate profile where every fact is tagged *confirmed*, *from resume* or *AI-inferred*, with evidence |
| Evaluate | **Eligibility firewall** (graduation year, degree, experience, work authorization, location) runs before any score; a skills match never overrides a failed requirement |
| Match | Explainable score (required/preferred skills, experience, projects, education, preferences), shown as HireMap's estimate, not an employer ATS score |
| Prepare | Per-job resume version from confirmed facts only, shown as original → suggested → reason → evidence; you approve, reject or edit each change; PDF download; screening answers; optional cover letter |
| Bring your own AI | OpenAI, Anthropic, Gemini, Groq, OpenRouter or a local endpoint; keys encrypted at rest; explicit consent before resume text is sent; daily/monthly/per-task limits; kill switch. Everything above except rewrites, cover letters and AI answers works without a key |
| Autopilot | Persisted workflows with schedule, pause/resume/cancel/retry, approval gate, daily package cap, restart recovery |
| Assisted form filling | Field-mapping plan and a Playwright runner for HireMap's own controlled test form. Not for real employer sites |
| Career GPS | Skill graph from real listings minus your confirmed skills, with prerequisites, evidence and persisted progress |

## Repository layout

```
backend/    Express 5 + Prisma 5 + PostgreSQL (src/lib = pure logic, src/routes, src/services, src/ingestion)
frontend/   React 19 + Vite + TypeScript (React Flow for graphs), HashRouter
docs/       plan, ledger, architecture, API, workflows, evaluation, case study, demo script
```

## Run it locally

Requirements: Node 20+, PostgreSQL 14+, a Firebase project (for sign-in).

```powershell
cd backend
copy .env.example .env      # fill in values; never commit .env
npm install
npx prisma generate
npx prisma migrate deploy
npm run dev
```
```powershell
cd frontend
npm install
npm run dev
```
Seed the company registry from `/admin/ingestion` (admin role) and run a sync; nothing is seeded automatically.

### Environment variables (names only)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection |
| `JWT_SECRET`, `ENCRYPTION_KEY` | session signing; AES-256-GCM key for stored AI keys |
| `FIREBASE_PROJECT_ID` | audience for Firebase ID-token verification |
| `FRONTEND_URL` | CORS origin |
| `PRIVATE_STORAGE_DIR` | where uploaded resumes live (outside any served folder; use a persistent volume) |
| `ENABLE_CRON`, `ENABLE_INGESTION` | set `false` to disable schedulers |
| `ALLOW_DEMO_DATA`, `ALLOW_LOCAL_LLM` | off by default; demo fixtures and custom LLM base URLs |
| `ENABLE_BROWSER_AUTOMATION`, `PUBLIC_API_URL` | optional: Playwright fill of the controlled test form |
| `TEST_DATABASE_URL` | optional: enables database integration tests (database name must contain "test") |

## Tests

```powershell
cd backend; npm test                 # 132 unit and evaluation tests, no database needed (Linux/WSL)
cd backend; npm run test:integration # needs TEST_DATABASE_URL; or run scripts/wsl-integration.sh on Windows
cd frontend; npm run build
```

## Deploying

Step-by-step runbook: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). The existing production database was created with `db push` and must be baselined before the migrations run. The free setup is Vercel + Neon/Supabase + Render free + a GitHub Actions schedule; resume files are stored in PostgreSQL because the free host has no disk.

## Known limitations

See [docs/DEVELOPMENT_LEDGER.md](docs/DEVELOPMENT_LEDGER.md). Highlights: resume parsing is rule-based and tuned on a few layouts; several older pages (dashboard, progress, resume, colleges, community, old career map) still show labelled sample data; real-employer form filling is not built; the workflow runner is single-instance; learning links are not included because none are verified.

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [API](docs/API_CONTRACTS.md) · [Agent workflows](docs/AGENT_WORKFLOWS.md) · [Career agent on n8n](docs/N8N_AGENT.md) · [Evaluation](docs/EVALUATION_REPORT.md) · [Open-source decisions](docs/OPEN_SOURCE_INTEGRATION.md) · [Case study](docs/PRODUCT_CASE_STUDY.md) · [Demo script](docs/DEMO_SCRIPT.md)

Third-party licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
