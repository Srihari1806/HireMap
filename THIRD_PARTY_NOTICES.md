# Third-party notices

**No third-party source code has been copied into this repository.** HireMap uses third-party packages through npm; each is covered by its own license, listed in `package.json` / `package-lock.json`. Generate a full license inventory with `npx license-checker --production` in `backend/` and `frontend/` before any release.

Projects studied for architecture only (no code reused): FreeHire (MIT), JobOps (Commons Clause), AIHawk (MIT), n8n (Sustainable Use License), roadmap.sh. Details and decisions: [docs/OPEN_SOURCE_INTEGRATION.md](docs/OPEN_SOURCE_INTEGRATION.md).

When a package is adopted that requires attribution (Apache-2.0 NOTICE files, MIT copyright lines in redistributed source), add its notice here in the same change. Planned: `ai` + `@ai-sdk/*` (Apache-2.0), `pg-boss` (MIT), `playwright` (Apache-2.0), `@xyflow/react` (MIT).

HireMap's ATS-coverage scorer, eligibility rules, normalizer and matching are original code.
