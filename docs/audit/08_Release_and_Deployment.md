# Release and Deployment

## 1. Integration candidate

| Item | Value |
|---|---|
| Development branch | `dev` |
| Frozen code candidate | `aad3a78b364aa2455f99a19ad9a42fcae9a3d1a9` (release PR may add docs-only commits) |
| Candidate CI | `test` success, run [47519481334](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47519481334/job/145672375774) / [47519487135](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47519487135/job/145672393574) |
| Previous `main` | `b48e560ac921f37d2a62cac0ef287bd4a34e34ff` |
| Release method | merge commit, `dev` → `main` PR |

## 2. Release gate

| Gate | Status |
|---|---|
| All development PRs merged to `dev` | YES (#6, #8, #9, #10, #11, #12, #13, #14, #15) |
| Governance merged | YES (#21, `6f3bbf4`) |
| Lockfile merged | YES (#22, `e5442b4`) |
| Audit docs merged | YES (#17, `249ae14`) |
| Release review findings fixed | YES (#24 `a2c8e55`, #25 `e893d77`, #27 `aad3a78`) |
| Candidate CI green on latest head | YES at `aad3a78` |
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

The code may be merged to `main` only after all code/CI/review gates pass. **Deployment must wait until the Owner sets `OAUTH_CLIENT_ID`** to the client ID(s) of the trusted ChatGPT/Gemini OAuth applications; otherwise the mandatory client pinning would reject all OAuth tokens. This is an explicit deployment blocker, not a code failure.

After that prerequisite:

1. `npx wrangler deploy` from a clean `main` checkout.
2. Run `GATEWAY_URL=… MCP_ACCESS_TOKEN=… MULTICA_PAT=… npm run test:live` from a network that can reach the Worker.
3. Record the deployed version tag and smoke result.

## 5. Rollback

1. Revert the release merge on `main` **and redeploy**; a git revert alone does not change the running Worker.
2. `npx wrangler rollback` can target the previous version tag recorded above.
3. No database, KV, R2, D1 or Durable Object migration exists, so rollback is code-only.
4. Secrets were not changed by this release.
