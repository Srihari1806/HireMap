# Career Intelligence Agent on n8n: audit and plan

## Design decision

HireMap already owns the deterministic engines (profile, eligibility firewall, match, truthfulness checks, BYOK LLM
layer with consent and budgets). **The logic stays in the backend**, where it is typed, tested and ownership-checked.
**n8n is the orchestration layer**: webhooks, sequencing, retries, the schedule and the Telegram/email delivery.

```
Frontend --JWT--> POST /api/agent/workflows/:name
                    |  N8N_WEBHOOK_BASE set?
        yes --------+-------- no (direct mode, same functions run in-process)
         v
   n8n webhook (x-hiremap-secret + user's JWT forwarded)
         v  HTTP Request nodes call back with the user's own JWT
   /api/agent/* step endpoints   (identity and ownership enforced as for any request)

Schedule Trigger (n8n) --secret--> POST /api/n8n/brief-batch --> Telegram / Email node
```

Why the user's JWT is forwarded instead of a shared "act as any user" secret: a compromised n8n instance can then
only act inside tokens it was handed (short-lived), not on every account. Only the scheduled brief needs a secret,
and that endpoint returns just the brief text and delivery address of users who opted in.

## What already exists and is reused

| Brief item | Existing module |
|---|---|
| Structured candidate, provenance, Zod | `lib/candidate.ts`, `routes/candidate.ts` |
| Resume PDF/DOCX parsing | `routes/resume.ts`, `lib/docx.ts`, `parseResume` |
| JD paste / URL import | `routes/radar.ts` `/manual`, `ingestion/normalize.ts` |
| Mandatory eligibility, separate from score | `lib/eligibility.ts` |
| Explainable match, evidence | `lib/match.ts` |
| Truthfulness check on generated text | `lib/tailor.ts` `verifyAgainstCorpus` |
| BYOK, consent, budget, Zod-validated LLM output | `services/llm.ts` |
| Application statuses and tracker | `lib/applicationStatus.ts`, `Application` |
| Scheduling secret pattern | `routes/cron.ts` |

## Gaps this work fills

1. **GitHub analysis**: public repos, README text, languages, package manifests. Evidence items with source `GITHUB`.
2. **Safe URL fetch** for public job listings (SSRF-guarded, size and time capped).
3. **Opportunity-fit score** with the brief's weights (skills 30, projects 25, experience 20, eligibility 15,
   preferences 10) and four categories. A mandatory eligibility failure is reported separately and blocks the category.
4. **Evidence mapping**: per requirement, strongest evidence, strength, missing proof, recommended action.
5. **Application strategy**: two projects to lead with, achievements, bullets to tailor, missing skills, interview
   topics, portfolio gap. Existing capability and suggested future work are labelled differently.
6. **Outcome tracking and insights**: shortlisted, rejection reason, interview feedback; patterns only above a
   minimum sample size.
7. **Daily brief** composed from real data, delivered by n8n.
8. **Four n8n workflow JSON files** plus an in-process direct mode.
9. **Evaluation**: 20 labelled job descriptions, measured results only.

## Honest limits decided up front

- LLM-dependent metrics (hallucination rate of generated evidence, latency, cost) need a real provider key. I do not
  have one, so those are produced by `npm run eval:ai` when a key is configured, and are reported as "not measured"
  until then. Deterministic extraction and scoring are measured now.
- Fit-category thresholds (75/55/35) are my choice, are constants in one file, and are labelled as such.
- "Consistency of scores" is measured as: same input gives the same score, and removing evidence never raises it.

## Order of work

1. Migration: outcome fields on `Application`, brief settings on `User`.
2. `lib/github.ts`, `lib/fit.ts`, `lib/evidenceMap.ts`, `lib/insights.ts`, `lib/brief.ts`, `lib/safeFetch.ts` + unit tests.
3. `routes/agent.ts`, `services/n8n.ts`.
4. `n8n/workflows/*.json` + structure test.
5. Evaluation dataset + eval test + measured report.
6. Frontend: Career Agent page, outcome control, brief settings.
7. README, setup, demo examples, ledger.
