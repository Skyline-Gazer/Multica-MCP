# Remediation Tracking

| Finding | Source | File | Severity | Fix commit | Regression test | Latest evidence | Status |
|---|---|---|---|---|---|---|---|
| Smoke only initialized/listed tools | WP-01 | `scripts/live-smoke.mjs` | High | `cbb6d46c` | `test/live-smoke.test.js` | PR #33 CI | FIXED |
| Smoke required unused PAT | WP-01 | `scripts/live-smoke.mjs` | Medium | `cbb6d46c` | missing-env test | PR #33 CI | FIXED |
| No MCP tools/call business path | WP-01 | `scripts/live-smoke.mjs` | High | `cbb6d46c` | JSON/SSE mock tests | PR #33 CI | FIXED |
| No E2E matrix / live boundary | WP-02 | `docs/audit/11_*` | High | `c5b87470` | `test/e2e-matrix.test.js` | PR #34 CI | FIXED |
| `pull_request_target` startup failure | WP-04 | `.github/workflows/governance.yml` | High | `6029a740` | `test/governance-review.test.js` | PR #36 runs | FIXED (advisory trigger) |
| Review states not unit-tested | WP-04 | `test/governance-review.test.js` | Medium | `6029a740` | stale/unresolved/pending/missing/target | PR #36 CI | FIXED |
| 45 capabilities vs 41 operations ambiguity | WP-03 | `docs/audit/10_*` | Medium | PR #38 | matrix validator | PR #38 CI | FIXED |
| Historical 14.1% mislabeled as current main | WP-03 | `docs/audit/00_*` | Medium | PR #38 | reconciliation table | PR #38 CI | FIXED |
| Branch/issue convergence absent | WP-06 | `docs/audit/14_*` | Medium | PR #38 | classification table | PR #38 CI | FIXED |

No finding was closed by assertion; each has a commit and a test or CI artifact.
