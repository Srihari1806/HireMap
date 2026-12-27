# API contracts

Base path `/api`. All routes need `Authorization: Bearer <Firebase ID token>` unless marked **public**. Errors are `{ "error": string }` with status 400 (validation), 401, 403 (consent/role), 404 (missing **or not yours**), 409 (wrong state), 422, 423 (emergency stop), 429, 501/502. Bodies are validated with Zod.

| Area | Routes |
|---|---|
| `auth` | `POST /register`, `POST /login`, `GET /me`, `PATCH /profile` |
| `radar` | `GET /companies`, `GET /facets`, `GET/POST /searches`, `DELETE /searches/:id`, `GET /watchlist`, `PUT/DELETE /watchlist/:id`, `POST/GET /manual`; admin: `POST /admin/seed`, `POST /admin/sync/:id`, `GET /admin/runs` |
| `jobs` | `GET /`, `GET /:id`, `POST /:id/save`, `PATCH /:id/status`, `GET /user/applications`, `GET /stats/overview` |
| `candidate` | `GET /`, `PUT /` (`confirm` promotes resume facts to confirmed), `POST /from-resume`, `POST /import-legacy`, `GET /matches`, `GET /matches/:jobId`, `GET /transferable` |
| `resume` | `POST /upload` (type, size and content checked), `GET /list`, `GET /:id/file` (owner only), `DELETE /:id`, `POST /ats-check` (job-specific, deterministic), `GET /ats-history`; `enhance-section` and `cover-letter` return 501 (use `prepare`) |
| `prepare` | `POST/GET /resume-versions`, `GET/DELETE /resume-versions/:id`, `PATCH /resume-versions/:id/changes/:changeId`, `POST /resume-versions/:id/changes` (bulk), `GET /resume-versions/:id/pdf`; `GET/POST /drafts`, `PATCH /drafts/:id`, `POST /drafts/:id/approve`, `POST /drafts/:id/reject` |
| `apply` | **public** `GET /test-form`, `POST /test-form/submit` (controlled test form, stores nothing); `POST /plan`, `POST /run` (501 unless browser automation enabled; approved package only) |
| `ai` | `GET/PUT /config`, `POST /consent`, `POST /test`, `GET /usage`, `POST /kill-switch`, `GET /audit` |
| `autopilot` | `GET /templates`, `GET/POST /workflows`, `GET/PUT/DELETE /workflows/:id`, `POST /workflows/:id/run`, `GET /workflows/:id/runs`, `POST /runs/:id/{approve,reject,pause,resume,cancel,retry}` |
| `gps` | `POST /generate`, `GET /`, `GET /compare`, `GET /:id`, `POST /:id/refresh`, `PATCH /:id/nodes/:nodeId`, `DELETE /:id` |
| `market` | `GET /?role=&days=` (coverage, skill demand, roles, locations, employers, employment type, weekly flow; computed only from collected listings, manual and demo rows excluded) |
| `analytics` | `POST /events` (only `onboarding_completed`, `job_match_viewed`), `GET /metrics` (your own metrics; null = no data), `POST /feedback` |
| `command-center` | `GET /` (new listings, eligible/strong counts, awaiting approval, deadlines, pipeline, recent runs, next learning steps, AI usage; every figure is a query on your data) |
| `roadmap` | older week-based roadmaps (`/skill-gap`, `/generate`, …) |
| `intelligence`, `admin` | legacy fit/stat endpoints; admin-only management |

## Key behaviours
- **Approve a package** `POST /prepare/drafts/:id/approve`: 409 unless a resume version exists, every proposed change is decided and every screening question is answered. Sets the application to `READY_TO_APPLY`. Submits nothing; returns the original apply URL.
- **Consent**: any call that sends resume/profile text returns 403 until `POST /ai/consent {accept:true}` for the current provider.
- **Run control**: illegal state changes return 409; unknown or others' runs return 404.
- **Never in any response**: stored API keys (only `hasKey` and last 4), other users' data, file paths.
