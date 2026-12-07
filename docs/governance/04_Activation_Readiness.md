# Ruleset Activation Readiness

Date: 2026-12-05. Active ruleset: `28813121`, unchanged.

## Platform finding

GitHub blocks `pull_request_target` by default in public repositories starting 2026-12-02. The previous Governance workflow used that trigger; every run ended in `startup_failure` with no jobs (observed on the temporary wrong-route PR #35, runs 47538970692 and others). The gate never executed.

The workflow now uses `pull_request`. It still checks out `scripts/governance-check.mjs` from the trusted base SHA, but the workflow definition itself comes from the PR. Therefore:

- `branch-route` and `review-closure` are **advisory**.
- They are **not** safe to make Required until a trusted trigger is available.
- A same-repository PR can edit the workflow definition; the job permissions in the file do not stop a PR from adding steps. The repository must set **Workflow permissions → Read repository contents** as the defense in depth. Do not grant write-token defaults.
- The native ruleset remains the authoritative merge gate (`test`, PR required, no force push/delete, thread resolution, no bypass).

## Activation options

| Option | Trust | Status |
|---|---|---|
| `pull_request` + base script | Workflow can be edited by PR; script is trusted | ACTIVE (advisory) |
| `pull_request_target` | Trusted base workflow | BLOCKED by GitHub public-repo policy; Owner can add an Actions event policy allowing this workflow |
| `workflow_run` after CI | Trusted default-branch workflow | REJECTED by Owner (OD-RI-05) as disproportionate; not implemented |

## Target ruleset

`.github/rulesets/Multica-MCP-branch-ruleset.activation.json` is identical to the active ruleset, including `require_extra_approval_for_unattributed_changes: true`. No new Required check is proposed while the trigger is advisory. If the Owner allows `pull_request_target` via an Actions event policy, a follow-up can add `branch-route` as Required after a real positive/negative run.

## Re-evaluation

The workflow re-runs on `pull_request` and `pull_request_review` (submitted/dismissed). GitHub does not expose thread resolution or commit-status completion as Actions triggers, so resolving a thread or a bot finishing does not automatically rerun the advisory check; re-run the workflow run from the Actions UI or push. The review-closure job re-reads threads and the head immediately before passing, so a late change fails rather than silently passing. Review-bot states are advisory evidence, not a required input; see `05_Review_Disposition_Policy.md`. The advisory result may be stale until rerun; it is not a Required check.

## Required approval count

`required_approving_review_count=0` is retained. The repository has one human owner; GitHub does not allow self-approval, so setting 1 would deadlock normal PRs. Review evidence comes from CI and bots, and this is documented rather than hidden.

## Qualification evidence

- Governance script unit tests: `test/governance-review.test.js` covers success, stale head, head advance during the run, unresolved thread, thread opened during the run, pending/skipped, missing status, wrong PR target, wrong repository with the same number, unrelated host, conflicting PR association, case-mismatched repository path, newest-status precedence and advisory API failure.
- Pagination portability: gh 2.46 rejects `--slurp`; the script paginates with `--paginate` and parses multi-line JSON. The fake gh validates the exact `--jq` filter value, and truncated/non-JSON streams are asserted to fail closed as `unavailable`. Verified on gh 2.46; newer gh versions are not exercised by the suite.
- Branch route unit test: `test/governance.test.js`.
- Integration: PR #35 produced `startup_failure` for every Governance run, proving the platform block rather than a rule pass.
- Post-change integration: see the PR that introduced this document; branch-route/review-closure run on `pull_request` and are advisory.

## Rollback

No active ruleset change was made. Reverting this PR restores the previous workflow file; the active ruleset remains `28813121`.
