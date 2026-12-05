# Ruleset Activation Readiness

Date: 2026-12-05. Active ruleset: `28813121`, unchanged.

## Platform finding

GitHub blocks `pull_request_target` by default in public repositories starting 2026-12-02. The previous Governance workflow used that trigger; every run ended in `startup_failure` with no jobs (observed on the temporary wrong-route PR #35, runs 47538970692 and others). The gate never executed.

The workflow now uses `pull_request`. It still checks out `scripts/governance-check.mjs` from the trusted base SHA, but the workflow definition itself comes from the PR. Therefore:

- `branch-route` and `review-closure` are **advisory**.
- They are **not** safe to make Required until a trusted trigger is available.
- The native ruleset remains the authoritative merge gate (`test`, PR required, no force push/delete, thread resolution, no bypass).

## Activation options

| Option | Trust | Status |
|---|---|---|
| `pull_request` + base script | Workflow can be edited by PR; script is trusted | ACTIVE (advisory) |
| `pull_request_target` | Trusted base workflow | BLOCKED by GitHub public-repo policy; Owner can add an Actions event policy allowing this workflow |
| `workflow_run` after CI | Trusted default-branch workflow | NOT IMPLEMENTED; needs a separate qualification because review bots may finish after CI |

## Target ruleset

`.github/rulesets/Multica-MCP-branch-ruleset.activation.json` is identical to the active ruleset. No new Required check is proposed while the trigger is advisory. If the Owner allows `pull_request_target` via an Actions event policy, a follow-up can add `branch-route` as Required after a real positive/negative run.

## Required approval count

`required_approving_review_count=0` is retained. The repository has one human owner; GitHub does not allow self-approval, so setting 1 would deadlock normal PRs. Review evidence comes from CI and bots, and this is documented rather than hidden.

## Qualification evidence

- Governance script unit tests: `test/governance-review.test.js` covers success, stale head, unresolved thread, pending/skipped, missing status and wrong target.
- Branch route unit test: `test/governance.test.js`.
- Integration: PR #35 produced `startup_failure` for every Governance run, proving the platform block rather than a rule pass.
- Post-change integration: see the PR that introduced this document; branch-route/review-closure run on `pull_request` and are advisory.

## Rollback

No active ruleset change was made. Reverting this PR restores the previous workflow file; the active ruleset remains `28813121`.
