# Remediation and PR Tracking

Integration branch: `dev`, created from `main` at `b48e560ac921f37d2a62cac0ef287bd4a34e34ff` on 2026-12-05. Merge method: merge commit (the only method allowed by the active ruleset). No direct pushes to `main` or `dev`; no force pushes; no admin bypass.

## 1. Existing PR convergence

| PR | Branch | Scope | Blocking findings before merge | Resolution | Merge commit |
|---:|---|---|---|---|---|
| #6 | `security/oauth-client-isolation-20261204` | OAuth client identity pinning | `OAUTH_CLIENT_ID` was undocumented; token-claim compatibility unverified | Mandatory `OAUTH_CLIENT_ID`; every present `azp`/`client_id` must match; deployment, ChatGPT and Gemini guides updated; runtime check signs `azp` | `d9aa6aa` |
| #8 | `docs/personal-self-hosted-product-principles-20261204` | AGENTS.md product/security scope | none | Merged as-is | `fd44a20` |
| #9 | `feat/read-parity-issue-wakeups-20261204` | Issue wakeups + system wakeups | none on latest head | Synced with `dev`; CI + Devin + Sourcery green | `af7c3e4` |
| #10 | `feat/read-parity-issue-relations-20261204` | Timeline, children, labels | Children rejected `{data:[…]}` with 403; compact keys; timeline `action`; cross-project guard | Unwrap one envelope level before the per-child project check; nested compact envelope support; runtime fixture uses `{data:[…]}` and asserts a child | `088d8af` |
| #11 | `feat/read-parity-catalog-20261204` | Agent/skill/workflow/runtime/squad/status catalogs | none on latest head | Synced with `dev`; CI + Devin + Sourcery green | `aa2368b` |
| #12 | `feat/read-parity-execution-20261204` | Issue metadata/environments/PRs/duplicates/pinned comments/subscribers | none on latest head | Synced with `dev`; CI + Devin + Sourcery green | `550f29b` |
| #13 | `feat/read-parity-project-details-20261204` | Project detail/progress/activity/members/resources | Compact project collections failed; `{project}` wrapper; `invalid_id` broke issue compatibility; CI failure | `get_project` unwraps `{project}`; compact keys for all four collections; issue routes keep `invalid_issue_id`, project routes use `invalid_project_id`; runtime check requests compact view explicitly | see `06`/release record |
| #14 | `feat/read-parity-agent-skill-details-20261204` | Agent/skill/workflow/squad detail reads | Agent task history crossed project boundaries; references were unusable; squad briefs envelope | Agent task history removed from REST/MCP (native CLI remains); squad briefs unwrap `{briefs:[…]}` and are asserted; no reference can be issued for an unavailable read | see `06`/release record |
| #15 | `docs/official-api-read-inventory-20261204` | Source-router inventory | Router inventory was being treated as official evidence | Marked historical; authoritative audit is `docs/audit/`; merged only as history | `464c29a` |

All existing development PRs were retargeted from `main` to `dev`; no duplicate PRs were created. Review threads were answered with the fixing commit and resolved only after the fix; no thread was dismissed or hidden.

## 2. New PRs in this round

| PR | Branch | Scope | Required evidence |
|---:|---|---|---|
| #17 | `docs/official-docs-audit-20261205` | Official documentation register, capability inventory, baseline/final matrices, gap analysis, E2E and release evidence | CI `test`; Devin/Sourcery review; audit TSVs recomputable |
| #21 | `chore/governance-ruleset-20261205` | Ruleset JSON + audit, qualification TSV, review-closure gate, activation/rollback | CI `test`; governance gate positive/negative runs; ruleset read-back |
| #22 | `chore/ci-lockfile-20261205` | Reviewed lockfile and `npm ci` | CI on Node 24; build + runtime checks |
| #24 | `fix/release-review-findings-20261205` | Nine release-review findings | CI, Devin, Sourcery, zero unresolved threads |
| release PR | `release/dev-to-main-20261205` | `dev` → `main` release | Full gate, current with `main` under strict checks, E2E evidence or explicit BLOCKED items |

## 3. Quality gate applied per PR

1. Base is `dev` (except the release PR, which is `dev` → `main`).
2. Latest candidate HEAD has `test` success from GitHub Actions.
3. Review bots actually enabled on the repository reviewed the latest HEAD: Devin Review (commit status) and Sourcery (check). CodeRabbit reported `skipped` because of its quota; `skipped` is **not** counted as approval.
4. Every review thread is either resolved with a fix or answered with evidence, then explicitly resolved; an answered-but-open thread still blocks the merge.
5. The branch is up to date with `dev` under strict required checks.
6. Merge uses a merge commit, preserving ancestry.

No assertion was removed, no test was skipped, and no authentication requirement was relaxed to obtain green CI.

## 4. Deferred by design

- Write operations: assignment, status, comments, wakeups, autopilots, quick actions. They trigger runs and require confirmation/idempotency/audit design.
- Analytics, inbox, workspace docs, autopilot runs, run messages: no documented HTTP transport, or personal/sensitive data requiring a separate contract.
- Agent task history: not project-scopable in the gateway; native CLI is the supported path.

## 5. Residual risks

- All newly added routes are community mappings of documented product behavior; the official docs do not specify their HTTP contract. They remain `DOCUMENTED_CAPABILITY_TRANSPORT_UNDOCUMENTED` until live qualification.
- Strict verified alignment is 0% without real credentials; this is a credential blocker, not a code pass.
- CodeRabbit quota was exhausted for this round; Devin and Sourcery provided the actual bot review.

## 6. Release review closure

The first dev→main release review found nine issues across the full diff. They were fixed in PR #24 before release:

1. OAuth accepted only one client ID, breaking a second connector. `OAUTH_CLIENT_ID` is now a comma-separated allowlist.
2. Compact project progress rejected valid count records. Progress keys are allowlisted with a raw fallback.
3. Compact squad briefs rejected `{briefs:[…]}`. Brief member fields are allowlisted.
4. Agent/skill labels and project activity envelopes were not unwrapped. `labels` and `entries` are recognized.
5. Issue metadata is an arbitrary scalar map. It is returned as a redacted map instead of being field-projected.
6. Workspace catalogs ignored `limit`/`offset` upstream. Pagination parameters were removed and the result is marked `not_paginated`.
7. Duplicate reads dropped the original issue. The full `duplicate_of` + `duplicates` object is returned.
8. Duplicate relations could cross projects. Every related record is project-checked and fails closed.
9. Agent `custom_args` could carry credentials, and machine/API token prefixes were not redacted. Both are redacted now.

The advisory governance workflow was also changed to `pull_request_target` and the trusted base revision so a PR author cannot rewrite the gate that evaluates it.
