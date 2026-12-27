# Case study: HireMap

## Problem
Job search for early-career candidates is repetitive and error-prone: finding real openings, working out whether you are even eligible, and rewriting the same facts for every application. Existing tools either list jobs, or auto-apply in ways that risk fabricated claims and duplicate submissions.

## Approach
Make the time to prepare a **truthful, relevant application package** the thing to reduce, and keep the human in control of everything consequential.

## Decisions that shaped it
1. **Eligibility before score.** A mandatory-requirement failure is shown as such and cannot be outweighed by a high skills match.
2. **Provenance on every fact.** Only confirmed or resume-extracted facts can appear in a document; AI inferences never do.
3. **Machine-checked AI.** Rewrites and answers are accepted only if they add no new numbers, known skills or names; otherwise the field stays for the user.
4. **Deterministic core, optional AI.** The product is useful without a key; AI adds rewrites, cover letters and draft answers.
5. **Approval, never submission.** Approving a package marks it ready; applying is the user's act on the original site.
6. **Honest unknowns.** Missing data stays missing; no score without readable requirements; no learning links without verification.

## What was built
Ingestion for 25 companies on two public ATS formats; candidate profile and evidence model; eligibility and match engine; truthful tailoring with diff review and PDF; BYOK gateway with consent and limits; persisted workflow runner with approvals and recovery; form-fill planning with a controlled test form; career skill graph.

## What was measured (and what was not)
- 121 automated unit and evaluation tests pass, including 26 eligibility cases, two-resume differentiation (scores >40 points apart on the same jobs), injection attempts in job text, invalid AI output, state-machine rules and 13 form-filling plan cases.
- A live fetch of the 25 registry boards during development parsed all 6,245 listings without parse failures (a point-in-time check, not a monitored rate).
- **Not measured:** time saved per application, resume correction rate, workflow reliability over time, activation, user feedback. No users have tested it. No database-backed, browser, or real-provider run has been recorded.

## Lessons
- A real-data run caught a URL-canonicalisation bug that would have merged ~700 distinct listings; the fix has a regression test.
- Removing fabricated statistics and marketing claims mattered more to credibility than any new feature.
- Constraints in the build environment (no database, no browser) forced logic into pure, testable modules, which is also the better architecture.

## Next
Run the integration suite on a real database; user-test the profile and diff screens; measure preparation time against a manual baseline; add a local browser runner for real application forms; verified learning resources; market-intelligence page.
