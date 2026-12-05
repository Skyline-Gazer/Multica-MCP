# Review Closure Gate

## Purpose

Enforce, deterministically and without an LLM in the loop:

1. A PR targeting `main` must come from this repository's `dev` branch.
2. The PR head used for review must still be the current head.
3. No review thread may remain unresolved.
4. Devin Review must have reported `success` on the current head. `pending`, `skipped`, `neutral` and old-SHA results are not approval.
5. GitHub Actions `test` must already be required by the ruleset; the gate does not duplicate it.

## Implementation

- Script: `scripts/governance-check.mjs` (`branch-route`, `review-closure`).
- Workflow: `.github/workflows/governance.yml`.
- Permissions: `contents: read`, `pull-requests: read`, `statuses: read`, `checks: read`. No secrets, no write scopes. Fork PRs therefore cannot obtain credentials or write access.
- Data sources: REST pull request, REST commit statuses, GraphQL review threads.
- Exit behavior: any failure prints `::error::…` and fails the job.

## Race handling

Review bots and CI finish after the PR event that starts the workflow. The gate is therefore **advisory**, not a Required check:

- The native ruleset already enforces the `test` check and review-thread resolution at merge time.
- If the gate runs before Devin finishes, it fails visibly and can be re-run with `workflow_dispatch` or the next push.
- It is not made Required until a deterministic refresh strategy exists. GitHub Actions has no event for review-thread resolution, so a Required gate could otherwise stay failed after a legitimate resolution.
- No constant polling service, lock, or extra infrastructure is introduced.

## Qualification

| Scenario | Method | Result |
|---|---|---|
| `main` PR from a feature branch | script with synthetic env | rejected (`branch-route`) |
| `main` PR from `dev` | script with synthetic env | accepted |
| Current head equals event head | audit PR head | accepted |
| Stale event SHA | script with previous SHA | rejected |
| Unresolved review thread | PR #19 (temp ruleset) | merge blocked; resolved → merged |
| Devin `success` on head | all merged PRs | accepted |
| Devin missing/skipped/neutral | logic path | rejected (no approval) |

## Activation decision

`branch-route` can be made Required after it exists on `main`, because it has no timing race and no write scope. `review-closure` stays advisory until a scheduled or bot-completion trigger is qualified. This is recorded rather than silently enabled.

## Rollback

Removing the workflow file or disabling the job has no effect on the native ruleset. The ruleset itself is backed up in `.github/rulesets/Multica-MCP-branch-ruleset.json` and can be re-imported with `PUT /repos/{owner}/{repo}/rulesets/{id}`.
