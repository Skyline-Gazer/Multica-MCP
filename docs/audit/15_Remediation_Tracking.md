# Remediation Tracking

| Finding | Source | File | Severity | Fix commit | Regression test | Latest evidence | Status |
|---|---|---|---|---|---|---|---|
| Smoke only initialized/listed tools | WP-01 | `scripts/live-smoke.mjs` | High | `cbb6d46c` | `test/live-smoke.test.js` | PR #33 CI | FIXED |
| Smoke required unused PAT | WP-01 | `scripts/live-smoke.mjs` | Medium | `cbb6d46c` | happy-path tests run with only GATEWAY_URL/MCP_ACCESS_TOKEN; missing-env test covers BLOCKED | PR #33 CI | FIXED |
| No MCP tools/call business path | WP-01 | `scripts/live-smoke.mjs` | High | `cbb6d46c` | JSON/SSE mock tests | PR #33 CI | FIXED |
| No E2E matrix / live boundary | WP-02 | `docs/audit/11_*` | High | `c5b87470` | `test/e2e-matrix.test.js` | PR #34 CI | FIXED |
| `pull_request_target` startup failure | WP-04 | `.github/workflows/governance.yml` | High | `6029a740` | trigger change verified by actual PR runs; no unit test | PR #36 runs | FIXED (advisory trigger; manually verified) |
| Review states not unit-tested | WP-04 | `test/governance-review.test.js` | Medium | `6029a740` | stale/unresolved/pending/missing/target | PR #36 CI | FIXED |
| 45 capabilities vs 41 operations ambiguity | WP-03 | `docs/audit/10_*` | Medium | PR #38 | manual count reconciliation against TSV rows and operations; matrix validator covers matrix structure only | PR #38 audit review | DOCUMENTED; final review pending |
| Historical 14.1% mislabeled as current main | WP-03 | `docs/audit/00_*` | Medium | PR #38 | manual reconciliation against `00`/`03`/`06`; no automated assertion | PR #38 audit review | DOCUMENTED; independent review required |
| Branch/issue convergence absent | WP-06 | `docs/audit/14_*` | Medium | PR #38 | manual branch/PR/issue readback; no automated assertion | PR #38 audit review | DOCUMENTED; independent review required |

`FIXED` is used only where a code or test artifact exists. Documentation-only counts and classifications are `DOCUMENTED` and require source/TSV reconciliation and independent review, not a claim of automated coverage. The latest runtime-runbook findings are addressed in PR #38; they remain open until verified and closed by the reviewer. Final CI/review evidence comes from the live PR, not this self-referential ledger.
