# Release and Deployment

## 0. 2026-12-06 remediation release candidate

| Item | Value |
|---|---|
| Development branch | `dev` |
| Main-history sync | PR #39, merge `87f8512` |
| Release candidate | `dev` HEAD at release PR creation plus docs-only release record |
| Release method | protected `dev -> main` merge commit PR |
| Runtime | `FINAL_RUNTIME_QUALIFICATION` locked; no deployment |
| Strict live alignment | 0/71 |

The earlier 2026-12-05 candidate below is historical. The new candidate contains the live smoke, E2E matrix, governance qualification and audit reconciliation; it does not contain runtime credentials or a production deployment.

## 1. Integration candidate

| Item | Value |
|---|---|
| Development branch | `dev` |
| Frozen code candidate | `4baca3b59854467d13c78208d7d2d6c3139ac3dd` (release PR may add docs-only commits) |
| Candidate CI | `test` success, run [47523398848](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47523398848/job/145684470113) |
| Previous `main` | `b48e560ac921f37d2a62cac0ef287bd4a34e34ff` |
| Release method | merge commit, `dev` → `main` PR |

## 2. Release gate

| Gate | Status |
|---|---|
| All development PRs merged to `dev` | YES (#6, #8, #9, #10, #11, #12, #13, #14, #15) |
| Governance merged | YES (#21, `6f3bbf4`) |
| Lockfile merged | YES (#22, `e5442b4`) |
| Audit docs merged | YES (#17, `249ae14`) |
| Release review findings fixed | YES (#24 `a2c8e55`, #25 `e893d77`, #27 `aad3a78`, #29 `48343d8`, #30 `4baca3b`) |
| Candidate CI green on latest head | YES at `4baca3b` |
| Review threads resolved | YES |
| Live E2E | **BLOCKED** (no credentials) |
| Deployment permission | Workers write is available to the authenticated Wrangler token |
| Production OAuth prerequisite | **BLOCKED** — `OAUTH_CLIENT_ID` is not present in the production Worker secrets; deploying this candidate would make OAuth return 503 |
| Production smoke | **BLOCKED (network)** — TLS handshake failure from this environment to `https://multica-mcp.r7a.workers.dev` |

## 3. Deployment state before release

- Worker: `multica-mcp`.
- Account: `f082535090d97b0927e4ed69c9a56685`.
- Workers.dev subdomain: `r7a`.
- Current production version tag observed through the Cloudflare API: `51b90035c8df440c81db049cd37c43b7`.
- Secret **names** observed via `wrangler secret list`: `ENABLE_OAUTH`, `MCP_ACCESS_TOKEN`, `MULTICA_PAT`, `MULTICA_PROJECT_ID`, `MULTICA_WORKSPACE_ID`, `OAUTH_ISSUER`, `OAUTH_JWKS_URL`, `OAUTH_RESOURCE`, `OAUTH_SUBJECT`. `OAUTH_CLIENT_ID` is absent. Values were not read.
- The Worker is not automatically built from `main` by a repository workflow; deployment is a manual `wrangler deploy` from an authorized environment. No production deploy is triggered by branch changes.

## 4. Release outcome

The release PR #23 was merged to `main` at `cd6e70632bedb1e9379544b233430ca037a3b4a6`; main CI `test` succeeded (run 47523657993). **Deployment must wait until the Owner sets `OAUTH_CLIENT_ID`** to the client ID(s) of the trusted ChatGPT/Gemini OAuth applications; otherwise the mandatory client pinning would reject all OAuth tokens. This is an explicit deployment blocker, not a code failure.

The historical deployment instructions are superseded by [the locked runtime qualification runbook](12_Final_Runtime_Qualification_Runbook.md). Remote smoke needs only `GATEWAY_URL` and `MCP_ACCESS_TOKEN` from the protected environment. Never pass an upstream PAT to the smoke client. No deployment is authorized by this historical document.

## 5. Rollback

1. Revert the release merge on `main` **and redeploy**; a git revert alone does not change the running Worker.
2. Use the explicitly recorded previous **version ID**, not a historical tag or an implicit default, under the production deployment lock in the current runbook.
3. No database, KV, R2, D1 or Durable Object migration exists, so rollback is code-only.
4. Secrets were not changed by this release.
