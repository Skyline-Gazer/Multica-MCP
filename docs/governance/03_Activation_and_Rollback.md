# Activation and Rollback

## 1. Active production ruleset

| Field | Value |
|---|---|
| Ruleset ID | `28813121` |
| Name | `Multica-MCP - Protected dev and main` |
| Enforcement | `active` |
| Targets | `refs/heads/dev`, `refs/heads/main` |
| Required check | `test` / integration `15368` |
| Strict base | true |
| Review thread resolution | true |
| Bypass actors | none |
| `current_user_can_bypass` | `never` |
| Created | 2026-12-05T19:07:23+08:00 |

Read-back was performed through `GET /repos/Skyline-Gazer/Multica-MCP/rulesets/28813121` after qualification. The exact importable configuration is stored in `.github/rulesets/Multica-MCP-branch-ruleset.json`.

## 2. Activation state

| Control | State | Notes |
|---|---|---|
| Native branch rules | ACTIVE | Verified by read-back and RS-01/02/03/12 |
| Required `test` check | ACTIVE | RS-04/05 |
| Review thread resolution | ACTIVE | RS-06 |
| `branch-route` CI gate | IMPLEMENTED, NOT REQUIRED | Becomes effective for `main` PRs once present on `main`; no timing race |
| `review-closure` CI gate | IMPLEMENTED, ADVISORY | Structural checks only; bot states are reported as advisory evidence. Not Required (OD-RI-05) |
| Human approvals | 0 required | Single-owner deployment; self-approval is impossible |

No required check name was added before that check existed and succeeded on a candidate. No protection was lowered.

## 3. Qualification evidence

Functional qualification used a temporary ruleset (`28813858`, name `TEMP qualification - delete after test`) targeting `refs/heads/qualification-*`, not production branches. Temporary PRs #18 (positive), #19 (strict/thread), #20 (failing check) were used, then #20 was closed and all temporary branches and the temporary ruleset were deleted. See `01_Ruleset_Qualification.tsv`.

## 4. Rollback

1. Export the current ruleset:
   `gh api repos/Skyline-Gazer/Multica-MCP/rulesets/28813121 > ruleset-backup.json`
2. Re-import the committed configuration if it drifts:
   `gh api -X PUT repos/Skyline-Gazer/Multica-MCP/rulesets/28813121 --input .github/rulesets/Multica-MCP-branch-ruleset.json`
3. To disable enforcement without deleting history:
   set `"enforcement": "disabled"` and PUT the same ruleset ID.
4. The governance workflow can be disabled by removing `.github/workflows/governance.yml` or disabling the workflow in the Actions UI. It has no secret and no write permission, so disabling it cannot expose credentials.

Do not delete the ruleset to "fix" a blocked merge; use a synchronization PR or re-run the failing check.

## 5. Pending after release

- Confirm `branch-route` runs and rejects a non-`dev` PR to `main` once the workflow is on `main`.
- Keep `branch-route` advisory until a trusted trigger exists (see `04_Activation_Readiness.md`); do not add it as Required while a same-repository PR can edit the workflow definition.
- Keep `review-closure` advisory. OD-RI-05 rejected a privileged `workflow_run` semantic gate and custom acknowledgement parser; no Required-check change is planned. See `05_Review_Disposition_Policy.md`.
