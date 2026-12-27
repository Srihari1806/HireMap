# Evaluation report

Only measured results are recorded. Reproduce with `cd backend && npm test` (needs `npx prisma generate` first).
Fixtures are synthetic (`backend/src/eval/fixtures.ts`): three resume layouts and hand-written jobs. They are not real people or postings.

## Run of 2026-12-26 (compiled output, in-process runner)
| Suite | Tests | Pass | Fail |
|---|---|---|---|
| Autopilot templates/status (existing) | 5 | 5 | 0 |
| Sprint 1 (file signatures, ATS, roadmap, status) | 7 | 7 | 0 |
| Ingestion (normalizer, dedupe, sync, adapters) | 15 | 15 | 0 |
| Candidate / eligibility / match / ATS / DOCX evaluation | 48 | 48 | 0 |
| **Total** | **75** | **75** | **0** |

## Against the acceptance targets in the brief
| Target | Status |
|---|---|
| 2 validated job-source integrations | Done: Greenhouse and Lever, run live on 2026-12-24 (25 companies, 6,245 listings, 0 parse failures) |
| 20 monitored companies | 25 registered; each board returned data once. Not yet monitored over time (no scheduler run against a database) |
| 20 resume and eligibility cases | 26 table-driven eligibility cases + 3 resume layouts + 20 match/ATS/safety cases. Synthetic fixtures only; no real-resume corpus |
| 10 controlled form-filling cases | **0. Not started** (Sprint 5) |
| 1 working BYOK integration | **Not done** (Sprint 4). An older provider layer exists and is unverified |
| 1 persistent scheduled autopilot | Not verified in this work |
| Zero unauthorized submissions | Nothing submits anything yet |

## What the evaluation covers
- Different resume layouts parse; absent facts stay null (CGPA absent in one layout); nothing from a job description is added to a candidate.
- Mandatory-requirement failure beats a perfect skill match; an eligible weaker job outranks an ineligible stronger one.
- Missing graduation year yields "insufficient information", not "eligible".
- Conflicting graduation years: the candidate-confirmed value wins, in both directions.
- AI-inferred skills never satisfy a requirement.
- Two different resumes produce clearly different scores for the same jobs (>40 points apart in the fixture).
- Instruction-like text inside a job description changes no outcome.
- Same inputs give identical output; the same resume gets different ATS results for different jobs.

## Not covered (known)
- Real-world resume variety: the parser is rule-based and tuned on three synthetic layouts. Two-column PDFs, scanned images and non-English resumes are untested. Expect misses; the profile screen exists so the candidate corrects them.
- Invalid AI output, provider failure, rate limiting, duplicate applications and form-filling: these belong to Sprints 4–5.
- No database-backed integration tests (no database is available in this environment).

## Sprint 4 additions (measured: 22 tests, all pass; suite 97/97)
- Invalid AI output: repaired once, then a 502 with nothing changed.
- Unsupported resume claims: rewrites that add a number, a known skill or a new proper name are rejected; uncited or unsupported screening answers become "needs your input".
- Malicious job text: injected instructions added nothing to the summary or rewrites.
- Policy: consent, kill switch, daily limit, budget and per-task cap each block the call; cache hits cost nothing.
- Still not covered: a live provider failure/timeout (the gate and parser are tested, the HTTP path is not), rate-limit responses from a real provider, duplicate-application attempts through the route (needs a database), form-filling (Sprint 5).

## Sprint 5 additions (measured: 24 tests, all pass; suite 121/121)
- Workflow: state machine rejects every illegal move (including resuming finished runs and approving a run that is not waiting); retry never repeats policy refusals; the per-day package cap cannot go negative.
- Career GPS: nodes come only from skills missing from the profile and present in listings; prerequisites ordered before dependents; same input gives identical output; zero listings yields zero nodes.
- Form filling: **13 controlled cases at plan level** (no browser). The brief's target of 10 cases is met for the decision layer only; **no case has been run through a real browser**, and no engine run has been exercised against a database (duplicate-run and restart-recovery behaviour are by design, not yet measured).
