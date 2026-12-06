# Repository Convergence

Inventory started 2026-12-05; statuses updated 2026-12-06 after #33/#34/#36/#38/#39 merged. This table is not a live snapshot. Refresh refs, PRs and issues immediately before authorized cleanup.

## Branch classification

| Branch | Classification | Reason |
|---|---|---|
| `main` | ACTIVE | released branch |
| `dev` | ACTIVE | integration branch; main history merged via PR #39 |
| `fix/live-smoke-qualification-20261205` | MERGED | PR #33 |
| `test/e2e-qualification-matrix-20261205` | MERGED | PR #34 |
| `chore/governance-trigger-qualification-20261205` | MERGED | PR #36 |
| `docs/remediation-convergence-20261205` | MERGED | PR #38 |
| `chore/ci-lockfile-20261205` | SUPERSEDED | merged via PR #22 |
| `chore/governance-ruleset-20261205` | SUPERSEDED | merged via PR #21 |
| `docs/final-candidate-2-20261205` | SUPERSEDED | merged via PR #28 |
| `docs/final-candidate-20261205` | SUPERSEDED | merged via PR #26 |
| `docs/gemini-web-mcp-integration-20261203` | SUPERSEDED | merged |
| `docs/official-api-read-inventory-20261204` | SUPERSEDED | merged via PR #15 |
| `docs/official-docs-audit-20261205` | SUPERSEDED | merged via PR #17 |
| `docs/personal-self-hosted-product-principles-20261204` | SUPERSEDED | merged via PR #8 |
| `docs/post-release-20261205` | SUPERSEDED | merged via PR #31 |
| `feat/read-parity-*` (6 branches) | SUPERSEDED | merged via PR #9–#14 |
| `fix/progress-fields-20261205` | SUPERSEDED | merged via PR #30 |
| `fix/release-*` (4 branches) | SUPERSEDED | merged via PR #24/#25/#27/#29 |
| `security/oauth-client-isolation-20261204` | SUPERSEDED | merged via PR #6 |
| `test/mcp-transport-qualification` | SUPERSEDED | merged |

Deletable candidates are `MERGED` and `SUPERSEDED` rows with no open PR and no independent commits. They are listed, not deleted in this historical table. The final convergence pass must, immediately before each deletion, re-read the ref SHA and PR state; abort if the SHA changed, an open PR references the branch, or a new PR appeared. Historical merged PR references are expected for merged branches and do not block deletion. Never delete while a contributor may be pushing. `dev` is retained.

## Open PRs

Historical set #33/#34/#36/#38 is merged; #39 merged main history into dev. The release PR is the remaining code PR. No production changes.

## Issues

| Issue | Classification | Note |
|---|---|---|
| #16 MCP over HTTP research | DONE | transport implemented and documented; close candidate |
| #7 Read parity | DONE | 45/71 implementation; remaining 26 are missing scope, not parity regressions |
| #5 Resource readback / wakeups | DONE | wakeups, agents, skills, workflows implemented |
| #4 OAuth isolation | DONE (code) / DEFERRED (runtime) | client allowlist code complete; Auth0 verification deferred |
| #2 Native event push / subscriptions | DEFERRED | explicitly out of read-only scope |
No duplicate issue was created. Closing issues requires Owner action.

## TODOs

No `TODO`/`FIXME` markers remain in tracked source. Deferred features are recorded only in issue #2 and the runtime runbook.

## Documents and workflows

- Audit: `docs/audit/00`–`15`.
- Governance: `docs/governance/00`–`04`.
- CI: `.github/workflows/ci.yml`, `governance.yml`, `live-qualification.yml`.
- Integration guides and README remain current for the OAuth allowlist and Node 22.18+.
- Deployment runbook: `docs/audit/12_Final_Runtime_Qualification_Runbook.md`.

## Single remaining runtime stage

`FINAL_RUNTIME_QUALIFICATION` — locked pending Owner authorization. The code release and authorized repository convergence are the preceding steps; this is the remaining runtime stage.
