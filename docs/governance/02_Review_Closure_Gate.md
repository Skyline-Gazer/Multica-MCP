# Review Closure Gate

## Purpose

Enforce, deterministically and without an LLM in the loop:

1. A PR targeting `main` must come from this repository's `dev` branch.
2. The PR head used for review must still be the current head.
3. No review thread may remain unresolved.
4. Devin Review must have reported `success` on the current head. `pending`, `skipped`, `neutral` and old-SHA results are not approval.
5. GitHub Actions `test` must already be required by the ruleset; the gate does not duplicate it.

## Implementation

- Script: `scripts/governance-check.mjs` (`branch-route`, `review-closure`); any other mode fails closed.
- Workflow: `.github/workflows/governance.yml`, triggered by `pull_request` (and review/thread events). GitHub blocks `pull_request_target` in public repositories by default since 2026-12-02, so this gate is advisory: it checks out the script from the trusted base SHA, but a same-repository PR can edit the workflow definition. Repository workflow permissions must stay read-only.
- Trusted code: only the script comes from the base revision (`github.event.pull_request.base.sha`). The workflow definition itself is PR-controlled under `pull_request`; a same-repository PR can change the steps. The gate is advisory, not a security boundary.
- Permissions: `contents: read`, `pull-requests: read`, `statuses: read`, `checks: read`. No secrets, no write scopes. Fork PRs therefore cannot obtain credentials or write access.
- Data sources: REST pull request, paginated REST commit statuses, paginated GraphQL review threads.
- Devin status must be `success` and its `target_url` must point at this PR on `app.devin.ai`. GitHub does not expose the status publisher in this API response, so this is an anti-confusion check, not cryptographic publisher authentication; the repository has no other status-writing app in normal operation.
- The PR head is re-read after all checks; an advance during evaluation fails the gate.
- Exit behavior: any failure prints `::error::…` and fails the job.

## Race handling

Review bots and CI finish after the PR event that starts the workflow. The gate is therefore **advisory**, not a Required check:

- The native ruleset already enforces the `test` check and review-thread resolution at merge time.
- If the gate runs before Devin finishes, it fails visibly and can be refreshed with **Re-run jobs** on the same PR check, or the next push. There is no `workflow_dispatch` path that would skip the `pull_request` context.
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
