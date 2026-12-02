# Multica MCP

A self-hosted, read-only remote Model Context Protocol (MCP) bridge for [Multica](https://multica.ai). Deploy it to your own Cloudflare account and let a trusted MCP client inspect projects, issues, comments, runs and usage without access to your execution hosts.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Skyline-Gazer/Multica-MCP)

**Experimental v0.1.0 — trusted single-user deployments only.** Core tests (11/11) and Wrangler dry-run bundling passed in [CI](https://github.com/Skyline-Gazer/Multica-MCP/actions/workflows/ci.yml). Cloud API compatibility, live deployment and client interoperability still require validation. OAuth and write tools are not implemented. This is an independent community project, not an official Multica or Cloudflare service.

## Architecture

```mermaid
flowchart TD
    A["MCP clients: CLI / desktop / agent harness"]
    subgraph W["Your Cloudflare account"]
        B["Worker /mcp: Streamable HTTP"]
        C["Bearer authentication"]
        D["Read-only tools and project checks"]
        E["Multica REST client"]
        S["Worker Secrets: upstream PAT + client credential"]
        B --> C --> D --> E
        S -. credentials .-> C
        S -. credentials .-> E
    end
    subgraph M["Multica Cloud — control plane"]
        F["REST API: projects / issues / comments / runs / usage"]
        G["Scheduler and task state"]
        F <--> G
    end
    H["Execution hosts — existing Multica daemons and AI runtimes"]
    A <-->|HTTPS / MCP| B
    E <-->|HTTPS GET| F
    G <-->|Task dispatch and status reports| H
```

The Worker is stateless and calls the Multica Cloud API directly. It does not run a scheduler, duplicate task state, invoke models, or connect to execution hosts. No KV, D1, R2 or Durable Objects are required.

## Quick deploy

1. Create a dedicated, expiring Multica personal access token in Settings. Obtain the full UUIDs of the workspace and project from Multica (for example, via its CLI list commands; consult installed CLI help).
2. Generate a **separate** client credential with `openssl rand -hex 32`. Store both credentials in a password manager.
3. Click **Deploy to Cloudflare** above. Sign in, authorize repository creation/connection and select your Worker name. The deploy template declares four required secrets; enter the values in the setup form, not in Git. If the dashboard does not prompt for them, add them under the Worker's **Settings → Variables and Secrets** as secrets before completing/retrying deployment. Never use plaintext repository variables for credentials.
4. Accept the default deploy command (`npm run deploy`). When deployment succeeds, copy the actual HTTPS Worker URL and append `/mcp`.
5. Validate the endpoint and compare tool output to Multica before trusting it. The service rejects missing or invalid configuration and does not offer anonymous access.

| Configuration | Value |
| --- | --- |
| `MULTICA_PAT` | Dedicated Multica personal access token |
| `MULTICA_WORKSPACE_ID` | Allowed workspace UUID |
| `MULTICA_PROJECT_ID` | Allowed project UUID |
| `MCP_ACCESS_TOKEN` | Independent 64-character random hexadecimal secret |

Cloudflare's deployment flow creates a repository in your own account. Keep your deployed configuration private. This template needs no paid-only storage binding, but usage remains subject to Workers plan limits and your Multica subscription.

## Connect an MCP client

Use the **Streamable HTTP** transport and your actual endpoint. Clients must support sending an Authorization header:

```json
{
  "mcpServers": {
    "multica": {
      "url": "https://your-worker.your-subdomain.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_ACCESS_TOKEN"
      }
    }
  }
}
```

This is an illustrative configuration; client-specific syntax varies. Use a client secret store or environment variable expansion where supported, never commit this configuration with real credentials. Do not use the Multica PAT in the client.

| Client | Compatibility |
| --- | --- |
| Header-capable Streamable HTTP clients | Intended target; live testing required |
| Claude Code / Cursor / Codex / other CLI clients | Use their remote MCP/header configuration; not certified yet |
| MCP Inspector | Use the local proxy with the bearer header; direct browser Origin requests are blocked |
| ChatGPT web and other OAuth-only clients | Not supported by this bearer-only version; OAuth and account eligibility are separate requirements |

### Verify access

An unauthenticated request to a configured endpoint should return HTTP 401. A deployment without valid configuration returns 503; requests carrying a browser Origin header return 403. Use the MCP Inspector or a compatible client to initialize, discover tools, and call `list_projects`. Test a known issue in the configured project, compare its comments/runs/usage with the source system, and verify a foreign project issue is refused. Do not publish raw response logs.

## Tools

| Tool | Inputs | Description |
| --- | --- | --- |
| `list_projects` | none | Return the configured project |
| `list_issues` | optional limit (1–50), offset | List issues in the configured project |
| `get_issue` | issue_id (UUID) | Issue detail |
| `get_issue_comments` | issue_id (UUID) | Comments returned by upstream |
| `get_issue_runs` | issue_id (UUID) | Run history |
| `get_issue_usage` | issue_id (UUID) | Usage telemetry |
| `get_active_task` | issue_id (UUID) | Active task snapshot |

Results include an observation timestamp. Data is an upstream snapshot, not a live subscription. Pagination, full comment threads and upstream payload schemas are not yet certified. Unpriced usage counters do not demonstrate zero cost. Unsupported shapes fail closed rather than silently inventing results.

## Local development and CLI deployment

Requires Node.js 22+ and npm.

```sh
git clone https://github.com/Skyline-Gazer/Multica-MCP.git
cd Multica-MCP
npm install
npm test
npm run build
umask 077
cp .dev.vars.example .dev.vars
# Edit .dev.vars privately, replacing all placeholders.
npm run dev
```

Connect to `http://localhost:8787/mcp` using a trusted header-capable client. Before production, review and commit a generated lockfile, verify the dry-run build, and run end-to-end tests with your dedicated account.

For manual deployment, authenticate Wrangler (`npx wrangler login`), configure the four secrets using `npx wrangler secret put NAME` (or the dashboard), and run `npm run deploy`. If Wrangler offers to create the Worker first, it must remain inaccessible until valid secrets are configured. Keep secrets out of command arguments, shell history and logs.

## Security model

- GET-only operation allowlist, fixed HTTPS upstream origin and no redirect following.
- Dedicated client bearer secret, no anonymous fallback, no browser-origin access; missing or invalid configuration fails closed.
- Single configured workspace and project; issue-specific operations verify membership before and after reading subresources.
- Upstream requests have a 12-second timeout and 512 KiB response cap per request. Known credential fields and configured secret strings are filtered; arbitrary sensitive content cannot be reliably sanitized.
- No application-level request/body logging or caching of tool results.

**Important limitations:** Multica PATs may have account-wide authority. Adapter membership checks are not atomic upstream authorization (a concurrent project move can create a race). Use an isolated, least-privilege account/workspace where possible. Do not share the bearer credential with untrusted clients or expose this as a multi-tenant service. Comments and task results may contain private data or prompt injection; treat them as data, not instructions. Rotate both credentials independently and revoke the PAT when retiring a deployment.

See [SECURITY.md](SECURITY.md) for reporting and deployment boundaries.

## Development status

- [x] Read-only REST adapter and MCP tool registration
- [x] Cloudflare deploy template and secret discovery metadata
- [x] Mock-based tests for authorization, scope and bounded responses
- [x] Successful Wrangler dry-run bundle in CI
- [ ] Committed dependency lockfile and reproducible install
- [ ] Live API, pagination and thread validation
- [ ] End-to-end deployed Worker / client interoperability tests
- [ ] Standard MCP OAuth authorization and revocation
- [ ] Independent security review before production

Write operations, agent dispatch, cancellation and automation are intentionally out of scope for the first release. Contributions that improve compatibility tests, documentation and security are welcome. Include sanitized reproducible fixtures rather than real credentials or workspace data.

## References

- [Multica authentication](https://multica.ai/docs/auth-tokens)
- [Multica API routes](https://github.com/multica-ai/multica/blob/main/server/cmd/server/router.go)
- [Cloudflare deploy buttons](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
- [Cloudflare MCP handler](https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/)
- [MCP specification](https://modelcontextprotocol.io/)

## License

See [LICENSE](LICENSE).
