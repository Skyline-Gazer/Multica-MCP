# Review Closure Check

## Purpose

Provide fast, deterministic feedback on structural review conditions without
pretending to be an independent security gate:

1. A PR targeting `main` must come from this repository's `dev` branch.
2. The PR head used for review must still be the current head.
3. No review thread may remain unresolved.
4. Review-bot states are reported as advisory evidence. `pending`, `skipped`,
   `neutral` and missing results are not approval, but they do not fail this
   advisory check.
5. GitHub Actions `test` remains the required cloud CI gate. The native ruleset
   enforces the PR, strict base and thread-resolution requirements.

Actionable findings and their dispositions are governed by
[05_Review_Disposition_Policy.md](05_Review_Disposition_Policy.md).

## Implementation

- Script: `scripts/governance-check.mjs` (`branch-route`, `review-closure`); any other mode fails closed.
- Workflow: `.github/workflows/governance.yml`, triggered by `pull_request` (and review events). GitHub blocks `pull_request_target` in public repositories by default since 2026-12-02, so this check is advisory: it checks out the script from the trusted base SHA, but a same-repository PR can edit the workflow definition. Repository workflow permissions must stay read-only.
- Trusted code: only the script comes from the base revision (`github.event.pull_request.base.sha`). The workflow definition itself is PR-controlled under `pull_request`; a same-repository PR can change the steps. The check is advisory, not a security boundary.
- Permissions: `contents: read`, `pull-requests: read`, `statuses: read`, `checks: read`. No secrets, no write scopes.
- Data sources: REST pull request, paginated REST commit statuses, paginated REST check runs, paginated GraphQL review threads.
- Pagination portability: `gh api --slurp` is not supported on gh 2.46 (verified locally: `unknown flag: --slurp`). The script uses `--paginate` with `--jq '.[]'` / `--jq '.check_runs[]?'` and parses one or more JSON values per line, including pretty-printed objects. Truncated or non-JSON output throws and is reported as `unavailable`; it is never treated as a successful subset.
- Bot states are printed as `REVIEW_ADVISORY <context>=<state>` for Devin Review, Sourcery and CodeRabbit. They are evidence, not a pass/fail input.
- The PR head is re-read after all checks; an advance during evaluation fails the check.
- Exit behavior: a stale head, unresolved thread, or thread opened during the run prints `::error::…` and fails the job. Bot unavailability does not fail it.

## Race handling

Review bots and CI finish after the PR event that starts the workflow. The check
is therefore **advisory**, not a Required check:

- The native ruleset already enforces the `test` check and review-thread resolution at merge time.
- If the check runs before a review bot finishes, it reports the observed state and still evaluates the structural conditions.
- It is not made Required. Owner decision OD-RI-05 rejected the proposed privileged `workflow_run` semantic gate and custom acknowledgement parser as disproportionate for this repository.
- No constant polling service, lock, or extra infrastructure is introduced.

## Qualification

| Scenario | Method | Result |
|---|---|---|
| `main` PR from a feature branch | script with synthetic env | rejected (`branch-route`) |
| `main` PR from `dev` | script with synthetic env | accepted |
| Current head equals event head | audit PR head | accepted |
| Stale event SHA | script with previous SHA | rejected |
| Unresolved review thread | PR #19 (temp ruleset) | merge blocked; resolved → merged |
| Devin success on current head | advisory output | reported as evidence |
| Devin pending/skipped/missing | unit fixture | reported; does not decide closure |

## Activation decision

`branch-route` may be considered for a Required check only after a trusted
trigger is available (for example, the Owner enables `pull_request_target` via
an Actions event policy). Under the current PR-controlled `pull_request`
workflow a same-repository PR can edit the job, so neither `branch-route` nor
`review-closure` is Required; the native ruleset remains the merge gate.
`review-closure` stays advisory. This is recorded rather than silently enabled.

## Rollback

Removing the workflow file or disabling the job has no effect on the native
ruleset. The ruleset itself is backed up in
`.github/rulesets/Multica-MCP-branch-ruleset.json` and can be re-imported with
`PUT /repos/{owner}/{repo}/rulesets/{id}`.
