# Open-Source Integration Decisions

Checked on **2026-12-24** against the GitHub API (license, last push, stars, archived flag), each project's LICENSE file, and the npm registry.
**Depth of inspection is stated per row.** "Metadata only" means I read license and activity data but not the source; no adoption decision below depends on code I haven't read except where marked *deferred*.
No third-party source code has been copied into HireMap so far.

| # | Project | Verified license | Activity | Inspected | Decision |
|---|---|---|---|---|---|
| 1 | [strelov1/freehire](https://github.com/strelov1/freehire) | MIT | pushed 2026-12-24, 4.1k★ | README, architecture doc | **Reference + possible API consumer. Not embedded.** |
| 2 | [speedyapply/JobSpy](https://github.com/speedyapply/JobSpy) | MIT | 2026-11-20, 5.1k★ | Metadata only | **Reject for production** (scrapes job boards that forbid it; Python service) |
| 3 | [Riley-Dorrington/job-board-aggregator](https://github.com/Riley-Dorrington/job-board-aggregator) (moved from Feashliaa) | MIT | 2026-12-23, 196★ | Metadata only | **Deferred** |
| 4 | [reactive-resume/reactive-resume](https://github.com/reactive-resume/reactive-resume) | MIT | 2026-12-24, 46.9k★ | Metadata only | **Deferred to Sprint 3/4**: study its resume JSON schema and PDF export; do not import the app |
| 5 | [xitanggg/open-resume](https://github.com/xitanggg/open-resume) | **AGPL-3.0** | last push 2024-10-29 | Metadata only | **Do not copy code.** Study ideas only |
| 6 | [DaKheera47/job-ops](https://github.com/DaKheera47/job-ops) | MIT-style + **Commons Clause** ("may not Sell the Software", incl. hosting for a fee) | 2026-12-18 | LICENSE file | **Architecture/product reference only** |
| 7 | [feder-cr/Jobs_Applier_AI_Agent](https://github.com/feder-cr/Jobs_Applier_AI_Agent) (AIHawk) | MIT | 2026-12-22, 32.9k★ | Metadata only | **Reference only.** Its approach is bulk auto-apply on third-party sites, which conflicts with HireMap's approval-first rule and site terms |
| 8 | [ValeriiZhyla/job-radar](https://github.com/ValeriiZhyla/job-radar) | MIT | 2026-12-22, 31★ | Metadata only | **Deferred** (small project) |
| 9 | [XelWorks/JobGraph](https://github.com/XelWorks/JobGraph) | Apache-2.0 (GitHub shows "Other"; LICENSE file is Apache 2.0) | 2026-09-06, 4★ | LICENSE file | **Deferred** (very small project) |
| 10 | [vercel/ai](https://github.com/vercel/ai) | Apache-2.0 (LICENSE file and npm; GitHub shows "Other") | 2026-12-24 | npm metadata | **Adopt in Sprint 4** (see Node note) |
| 11 | [timgit/pg-boss](https://github.com/timgit/pg-boss) | MIT | 2026-12-21 | npm metadata | **Adopt in Sprint 5** (see Node note) |
| 12 | [triggerdotdev/trigger.dev](https://github.com/triggerdotdev/trigger.dev) | Apache-2.0 | 2026-12-23 | Metadata only | **Reject for now**: extra service to host; pg-boss covers the need on the existing Postgres |
| 13 | [n8n-io/n8n](https://github.com/n8n-io/n8n) | **Sustainable Use License**; `.ee.` files need an enterprise license | 2026-12-24 | LICENSE.md | **Do not embed or redistribute.** Study its workflow model only |
| 14 | [microsoft/playwright](https://github.com/microsoft/playwright) | Apache-2.0 | 2026-12-24 | npm metadata | **Adopt in Sprint 5** for the controlled form |
| 15 | [browserbase/stagehand](https://github.com/browserbase/stagehand) | MIT | 2026-12-23 | Metadata only | **Deferred**; only if deterministic Playwright mapping measurably fails |
| 16 | [xyflow/xyflow](https://github.com/xyflow/xyflow) (React Flow) | MIT | 2026-12-23 | npm metadata | **Already a dependency** (`@xyflow/react`); use for Career GPS / workflow view |
| 17 | roadmap.sh ([kamranahmedse/developer-roadmap](https://github.com/kamranahmedse/developer-roadmap), now `nilbuild/developer-roadmap`) | GitHub reports "Other"; I could not retrieve a LICENSE file | 2026-12-22 | Metadata only | **Do not copy content.** Write original roadmap content |

## Detail: FreeHire (the Sprint 2 decision)

- **What it is:** a Go monolith plus workers, with Redis, object storage and a search index. 486 source adapters, millions of postings. Hosted product with a paid Pro tier.
- **Why not embed:** running a Go service, Redis and S3 for one engineer is more than the MVP needs, and its hosted data's terms of use are not something I have read. I am **not ingesting its dataset** until those terms are confirmed.
- **What I did instead:** wrote direct Greenhouse and Lever adapters (`backend/src/ingestion/`). Both ATS APIs are public and documented, and were validated live (below).
- **What I took from it (ideas, not code):** one normalized schema; dedupe on a stable key; closing postings only after they have been unseen for a while (it uses 48h; HireMap uses a 24h grace plus a complete-fetch guard); facets derived from dictionaries rather than guessed.
- **Later options:** consume its HTTP API/MCP for Ashby/Workday coverage once its terms are read, or add Ashby/Workday adapters directly.

## Live validation of the adopted job sources (run 2026-12-24)

25 registered companies (20 Greenhouse, 5 Lever); every board returned data with **0 parse failures**; **6,245 listings**, 6,245 distinct canonical URLs. One board (Spotify on Lever) returned 0 listings and was dropped from the registry. This run found one real bug (stripping `gh_jid` would have merged ~700 Stripe listings into one) which is now covered by a regression test.

## Cross-cutting constraints found

- **Sprint 5 decisions:** pg-boss not adopted (Node 22, existing Postgres-backed runner); Playwright optional, loaded on demand; React Flow (`@xyflow/react`, MIT) used for Career GPS.
- **Sprint 4 decision:** the existing `services/llm.ts` provider layer was kept; the Vercel AI SDK (`ai`) was not added.
- **Node version.** `ai`, `@ai-sdk/*` and `pg-boss` require **Node ≥ 22**; `render.yaml` pins `NODE_VERSION: 20.10.0`. Deploy configs must move to Node 22 before Sprints 4–5.
- **pdf-parse 2.x** (npm latest) differs from the 1.x currently installed; **mammoth** (BSD-2-Clause) is the candidate for DOCX text extraction.
- **Licenses to avoid copying code from:** AGPL-3.0 (OpenResume), Commons Clause (JobOps), Sustainable Use (n8n).

## Still to do before this document is complete
Pinned versions/commits per adopted package, per-project source reading for rows marked "Metadata only", effort estimates, and test results for Sprints 3–5 integrations.
