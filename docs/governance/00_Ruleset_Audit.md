# Ruleset Audit — Multica-MCP

Date: 2026-12-05. Authoritative GitHub documentation:

- <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets>
- <https://docs.github.com/en/rest/repos/rules>

## 1. Scope and method

The Owner-provided `Multica-MCP-branch-ruleset.json` was not present in the workspace or repository. The audit therefore read the **active imported ruleset** back from GitHub (`id=28813121`) and validated it field by field against the official REST schema and ruleset behavior. No rule was deleted, weakened or silently overwritten.

Active configuration read-back:

| Field | Observed |
|---|---|
| name | `Multica-MCP - Protected dev and main` |
| target | `branch` |
| enforcement | `active` |
| include refs | `refs/heads/dev`, `refs/heads/main` |
| bypass actors | none |
| `current_user_can_bypass` | `never` |
| rules | deletion, non_fast_forward, pull_request, required_status_checks |
| required approvals | 0 |
| dismiss stale reviews | true |
| last-push approval | false |
| review thread resolution | true |
| allowed merge methods | `merge` only |
| required check | `test`, integration `15368` (GitHub Actions) |
| strict required checks | true |
| enforce on create | false |
| unattributed changes extra approval | true |

## 2. Official-schema validation

| Item | Verdict | Evidence |
|---|---|---|
| JSON is accepted by the rulesets API | PASS | Imported and read back with `enforcement=active` |
| Target and branch matching are exact | PASS | `include` contains only `refs/heads/dev` and `refs/heads/main` |
| Force push blocked | PASS | `non_fast_forward` rule; qualification RS-02 |
| Deletion blocked | PASS | `deletion` rule; qualification RS-03 |
| Direct push blocked | PASS | `pull_request` rule; qualification RS-01 |
| Required check can be configured | PASS | `test` + integration `15368`; qualification RS-04 |
| Strict base policy works | PASS | qualification RS-05 |
| Review thread resolution works | PASS | qualification RS-06 |
| Merge method compatible with repository | PASS | `allowed_merge_methods=["merge"]`; repo allows merge commits |
| No bypass actor | PASS | `bypass_actors=[]`, `current_user_can_bypass=never`; RS-12 |
| Free/public plan supports the ruleset | PASS | Ruleset is active on a public repository |
| Multiple rulesets compose | PASS | Only one repository ruleset exists; no conflicting organization ruleset observed via the API |

## 3. Defects and gaps

The active ruleset has **0 schema defects**. It has **three governance gaps** that native rules cannot close:

1. **Branch route**: GitHub rulesets cannot require that a `main` PR originates from `dev`. This needs a CI check. Implemented in `.github/workflows/governance.yml` job `branch-route`.
2. **Review bot freshness**: a ruleset can require a check name, but cannot express "Devin Review succeeded on the current head and was not skipped/neutral". A required bot check would also deadlock when the bot is unavailable or quota-limited. Implemented as an advisory `review-closure` job.
3. **Zero required human approvals**: correct for a single-owner personal project (self-approval is not possible), but it means the review evidence comes from CI and bots, not a second human. This is documented, not a defect.

Additional operational findings:

- The `test` workflow runs on both `push` and `pull_request`, producing two check runs with the same context for the same SHA. Qualification found no false pass: a failing or missing run leaves the PR blocked. The duplicate is retained because the workflow must also validate `dev` pushes.
- `strict_required_status_checks_policy=true` makes every PR `BEHIND` after the base advances; this is intended and was exercised repeatedly during the merge train.
- `require_extra_approval_for_unattributed_changes=true` did not block any of the nine merged PRs, all of which were authored by the repository owner.
- `do_not_enforce_on_create=false` was set, yet creating `dev` from `main` via the refs API succeeded. The exact interaction between creation and required-status enforcement is therefore treated as observed behavior, not as a guarantee; the ruleset does not rely on it for protection.

## 4. Native vs CI coverage

| Requirement | Native ruleset | CI gate |
|---|---|---|
| Protected `dev` and `main` | YES | — |
| Mandatory PR, no direct push | YES | — |
| No force push / no deletion | YES | — |
| Required `test` check, latest base | YES | — |
| Review thread resolution | YES | — |
| `main` only from this repo's `dev` | NO | `branch-route` |
| Bot review on current head, not skipped | NO | `review-closure` (advisory) |
| No bypass actors | YES | — |

## 5. Verdict

The active ruleset is **correct for the requirements it can express** and is verified active by read-back plus functional qualification. The two custom gates are implemented in CI but are **not yet Required**; the native ruleset already enforces thread resolution and the `test` check, so this does not create a merge hole for those controls. The branch-route gate becomes effective for `main` PRs once this workflow is present on `main` (release PR).

**Ruleset verdict: `RULESET_QUALIFIED_AND_ACTIVE`.** Review-closure activation is deliberately pending (`RULESET_QUALIFIED_PENDING_ACTIVATION` for that advisory check only).
