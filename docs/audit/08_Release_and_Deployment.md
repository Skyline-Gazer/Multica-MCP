# Release and Deployment

## 1. Integration candidate

| Item | Value |
|---|---|
| Development branch | `dev` |
| Frozen candidate | `e5442b409572b827f70e7fee4bd36acb5546cf8c` |
| Candidate CI | `test` success, run [47517594386](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47517594386/job/145666490964) |
| Previous `main` | `b48e560ac921f37d2a62cac0ef287bd4a34e34ff` |
| Release method | merge commit, `dev` → `main` PR |

## 2. Release gate

| Gate | Status |
|---|---|
| All development PRs merged to `dev` | YES (#6, #8, #9, #10, #11, #12, #13, #14, #15) |
| Governance merged | YES (#21, `6f3bbf4`) |
| Lockfile merged | YES (#22, `e5442b4`) |
| Audit docs merged | PR #17 (this PR) |
| Candidate CI green on latest head | YES at `e5442b4`; re-verified after documentation PRs |
| Review threads resolved | YES |
| Live E2E | **BLOCKED** (no credentials) |
| Deployment permission | Workers write is available to the authenticated Wrangler token; deployment is technically possible |
| Production smoke | **BLOCKED (network)** — TLS handshake failure from this environment to `https://multica-mcp.r7a.workers.dev` |

## 3. Deployment state before release

- Worker: `multica-mcp`.
- Account: `f082535090d97b0927e4ed69c9a56685`.
- Workers.dev subdomain: `r7a`.
- Current production version tag observed through the Cloudflare API: `51b90035c8df440c81db049cd37c43b7`.
- Existing secrets are present (deployment history shows `MULTICA_PAT`, workspace/project, `MCP_ACCESS_TOKEN`, OAuth settings); secret values were not read.
- The Worker is not automatically built from `main` by a repository workflow; deployment is a manual `wrangler deploy` from an authorized environment. No production deploy is triggered by branch changes.

## 4. Release outcome

The `dev` → `main` release PR and post-merge deployment status are recorded in the final audit verdict and in the PR itself. If deployment or the post-deploy smoke test cannot be completed, the release is still merged only when all code/CI/review gates pass; the smoke gap is reported as `BLOCKED`, never as success.

## 5. Rollback

1. `gh pr revert` the release merge on `main`, or redeploy the previous Worker version from the Cloudflare dashboard/API.
2. The previous Worker version tag is recorded above; `wrangler rollback` can target it.
3. No database, KV, R2, D1 or Durable Object migration exists, so rollback is code-only.
4. Secrets were not changed by this release.
