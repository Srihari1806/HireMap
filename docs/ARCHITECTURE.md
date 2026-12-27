# Architecture

```
Browser (React) ──Firebase ID token──▶ Express API ──▶ PostgreSQL (Prisma)
                                          │
        ┌─────────────┬──────────────┬────┴─────────┬───────────────┐
   ingestion      candidate/match   prepare        autopilot       gps
 (Greenhouse,    (profile, firewall, (tailor, screening, (workflow runner,   (skill graph)
  Lever, manual)  score)             PDF)          approvals)
                                          │
                                  AI gateway (BYOK) ──▶ user's provider
```

## Principles
1. **Pure logic in `backend/src/lib`**, no database or network: eligibility, match, tailoring checks, screening, form planning, GPS, workflow rules. This is where most tests live.
2. **Routes are thin**: authenticate, check ownership, validate with Zod, call lib/services.
3. **Deterministic first, AI optional.** Discovery, eligibility, matching, resume reordering, GPS and form planning never call an AI.
4. **Facts carry provenance** (`CONFIRMED`, `RESUME`, `INFERRED`); only the first two count anywhere a claim is made.
5. **Untrusted input** (job text, resumes, scraped content) is fenced as data in prompts, and AI output is accepted only after schema and fact checks.
6. **Human approval gates** every consequential step; nothing is submitted to an employer.

## Identity and ownership
`middleware/auth.ts` verifies the Firebase ID token (Google x509 certs, RS256, audience and issuer) and derives the user from it. Every user-specific query includes `userId` in the `where`. Manual jobs are visible only to their creator (`createdById`).

## Data (PostgreSQL is canonical)
Ingestion: `Company`, `Job` (unique `source+externalId`, unique canonical URL), ingestion runs. Candidate: `CandidateProfile` (versioned JSON with provenance), `Resume` (private file storage key). Preparation: `ResumeVersion` (base doc + changes), `ApplicationDraft` (unique per user+job). Tracking: `Application` (unique per user+job). Automation: `Workflow`, `WorkflowRun` (queue, log, context). Learning: `Roadmap.graph`. AI: `AIConfig` (encrypted key, consent, limits), `LLMCall` (usage, cost, cache), `AuditLog`.
Migrations are additive and versioned; production deploys use `prisma migrate deploy`, never `db push`.

## Ingestion pipeline
Registry → adapter (Greenhouse, Lever) → fetch with rate limit and backoff → parse → normalise (never invent unknown fields) → dedupe (canonical URL, fingerprint) → upsert → expiry after 24 h unseen on a complete fetch. Ports (`SourceAdapter`, `IngestStore`) keep it testable without a database.

## Match and eligibility
`checkEligibility` returns ELIGIBLE / POTENTIALLY_ELIGIBLE / INELIGIBLE / INSUFFICIENT_INFORMATION from mandatory rules only. `evaluateMatch` then scores components, drops unknown components and renormalises weights; with no readable skills there is no score. Ranking orders by eligibility tier first, then score.

## AI gateway
`services/llm.ts`: provider adapters, AES-256-GCM key storage, a pure `gate()` (kill switch, consent per provider, daily limit, monthly budget, per-task cap), response cache, retries, cost logging, secret redaction, Zod-validated structured output with one repair attempt.

## Workflow runner
See [AGENT_WORKFLOWS.md](AGENT_WORKFLOWS.md). In-process, Postgres-persisted, single instance.

## Decisions and trade-offs
| Decision | Why | Revisit when |
|---|---|---|
| Keep own provider layer, no Vercel AI SDK | Already has crypto, cache, budgets; SDK needs Node 22 | Node upgrade |
| No pg-boss | Same Node constraint; runner already persists | Multiple instances |
| Rule-based resume parsing | Deterministic, free, explainable; user confirms | Real-world accuracy data says otherwise |
| Direct ATS adapters instead of FreeHire | MIT code but unread data terms | Terms reviewed |
| No Firebase Admin SDK | Needs a service-account secret; token checks are equivalent | Revocation checks needed |
| PDF writer in-house | No dependency, fits the text-only ATS use | Rich layouts needed |

## Not built
Real-employer form filling, Gmail/Calendar, Ashby/Workday adapters, node-based workflow editor. Market Intelligence, analytics events, feedback and the Command Center were added after Sprint 6 (see the ledger).
