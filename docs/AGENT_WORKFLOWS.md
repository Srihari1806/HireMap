# Agent workflows

## Engine
Workflows are graphs (`trigger → discover → match → filter → draft → approval → track → notify`) stored as JSON in `Workflow.graph`. A run is a `WorkflowRun` row in PostgreSQL: status, a saved **queue** of the nodes still to execute, the log, and the working context. The queue is written after every node, so a pause, a failure or a server restart continues at the exact node.

**Decision:** no pg-boss for now. The engine already persists everything in Postgres and runs in-process; pg-boss needs Node ≥ 22 (the deploy pins 20.10) and adds a second moving part. Adopt it, or a DB lease, before running more than one server instance (see Limits).

## Run states
`RUNNING, PAUSED, WAITING_APPROVAL, DONE, FAILED, STOPPED, REJECTED, CANCELLED`. All changes go through `lib/workflow.ts#transition`; anything else is a 409. Finished runs cannot be resumed. `approve` only works from `WAITING_APPROVAL`.

| Action | From | To |
|---|---|---|
| pause | RUNNING | PAUSED (takes effect between nodes) |
| resume | PAUSED | RUNNING |
| retry | FAILED | RUNNING (from the failed node; max 3) |
| cancel | RUNNING, PAUSED, WAITING_APPROVAL, FAILED | CANCELLED |
| approve / reject | WAITING_APPROVAL | RUNNING / REJECTED |

## Limits and safety
- Emergency stop (kill switch) is checked before every node.
- Hourly run cap, 60-step cap, per-run package cap, **per-day package cap** (`maxPerDay`, default 5).
- Per-node retry: up to 3 attempts, 0.5 s / 1 s backoff, **only for transient errors** (network, 500/503/504). Consent, budget, limit and validation refusals are never retried.
- Draft creation is idempotent: one package per user and job (database unique constraint); an existing package is never overwritten, so retries and re-runs cannot duplicate.
- The approval node stops the run. Approving adds jobs to your tracker as SAVED. **Nothing is ever submitted to an employer by a run.**
- Each log line records node, type, attempts and milliseconds.

## Nodes
- **discover**: active, unexpired listings not already tracked; logs how many close within 7 days.
- **match**: with a confirmed candidate profile, runs the eligibility firewall (ineligible jobs are removed) then the evidence-backed score; jobs with no readable skills are not recommended. Without a confirmed profile it says so in the log and falls back to account skills.
- **filter**: minimum score, top N.
- **draft** ("Prepare packages"): rule-based tailored resume version plus, if you consented to AI, a fact-checked cover letter. Skips (and logs) when the profile is not confirmed.
- **track / notify**: as before.

## Restart recovery
On boot, runs left `RUNNING` continue from their saved queue. Safe because every node is idempotent. Runs `PAUSED`, `WAITING_APPROVAL` or `FAILED` wait for you.

## Assisted form filling
`lib/formfill.ts` turns field descriptors plus your confirmed facts and approved answers into a plan: fill, select, upload, or "missing / uncertain / needs you". It never fills passwords, sensitive personal fields or CAPTCHAs (hand-off), never guesses a required answer, and reports unknowns. `services/browser.ts` runs a plan against **HireMap's own controlled test form** (`/api/apply/test-form`) with Playwright, only for an approved package, only when `ENABLE_BROWSER_AUTOMATION=true` and Playwright is installed. Submission on the test form needs an explicit flag and is recorded as `CONFIRMED` only if the confirmation text is on the page, otherwise `UNCERTAIN`. No endpoint submits to a real employer.

## Limits
- In-process runner: correct for one server instance only.
- Field extraction from real third-party pages and a watchable human hand-off session are not built; real sites need a local runner.
- Playwright has not been run here (not installed in this environment).
- Deadline alerts are a log line in discover, not a notification yet.
