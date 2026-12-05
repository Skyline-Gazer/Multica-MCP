# Connect Gemini Web to Multica-MCP using Auth0

**Status (2026-12-03):** Owner-reported successful Gemini Web connection to the existing single-owner Multica-MCP deployment. The successful connection was reported after using Gemini's **Connected Apps → Custom apps** flow and an Auth0-backed `/mcp/oauth` endpoint. This is **not** yet independent evidence that every tool, refresh flow, revocation path, or authorization boundary passed live tests.

This guide covers **Gemini Apps on the web** (`gemini.google.com`), **not** Gemini API, Gemini CLI, Antigravity, Gemini Enterprise, or a separate `/devmode` requirement. It reuses the same Worker and external Auth0 authorization server as [ChatGPT integration](chatgpt-integration.md); it does not add a new gateway endpoint or enable write operations.

## 1. Architecture and prerequisites

```text
Gemini Web (custom Connected App)
    │ HTTPS + OAuth 2.0 authorization
    ▼
Cloudflare Worker /mcp/oauth  ◄── Auth0 (issuer, JWKS, user login, access token)
    │ validates RS256 JWT, audience, scope and pinned subject
    ▼
Multica-MCP read-only tool handlers
    │ upstream PAT held only in Worker secrets
    ▼
Multica Cloud API (configured workspace/project)
```

Prerequisites:

- Deployed Multica-MCP with a functioning `/mcp/oauth` endpoint, HTTPS, `ENABLE_OAUTH=true`, `OAUTH_RESOURCE`, `OAUTH_ISSUER`, `OAUTH_JWKS_URL`, `OAUTH_SUBJECT` and `OAUTH_CLIENT_ID` configured. If Gemini uses a different Auth0 application than ChatGPT, include both client IDs in `OAUTH_CLIENT_ID` as a comma-separated list. The original four gateway secrets remain unchanged.
- An Auth0 API with **Identifier exactly equal to** `https://YOUR-WORKER.example/mcp/oauth`, RS256, and delegated `multica:read` permission. Configure the issuer's RFC 8707 resource-parameter compatibility as required by the deployed gateway. See the detailed [Auth0 setup runbook](chatgpt-integration.md).
- An authorized Auth0 login identity matching the Worker's pinned `OAUTH_SUBJECT`. The Auth0 Dashboard administrator is not automatically the application login user.
- A Gemini account that **actually displays** **Settings → Connected Apps → Custom apps → Add a custom app**. Google currently documents eligibility limitations (personal account, age, geography, history, language); actual feature availability may differ. Do not infer lack of Connected Apps support merely because `gemini.google.com/devmode` is unavailable.
- Access to the Auth0 application's **Allowed Callback URLs** settings. Keep existing ChatGPT callbacks.

**Never** enter the upstream `MULTICA_PAT` or static `MCP_ACCESS_TOKEN` into Gemini's OAuth Client ID/Secret fields or the MCP URL. Do not include credentials in screenshots or Git.

## 2. Configure Gemini Web

1. Visit [Gemini Web](https://gemini.google.com/), open **Settings → Connected Apps** (in some layouts, **Personal Intelligence → Connected Apps**).
2. Under **Custom apps**, select **Add a custom app**.
3. Enter the public HTTPS MCP URL, **ending in `/mcp/oauth`**. For example: `https://YOUR-WORKER.example/mcp/oauth`. Do **not** use `/mcp`, the REST API, or the bare Worker origin.
4. If automatic Dynamic Client Registration is unavailable, expand **Advanced settings / Show more**. Gemini's UI can offer **OAuth Client ID**, **OAuth Client Secret**, and **Copy redirect URI**.
5. Use the **Client ID of the Auth0 application registered for Gemini**. The secret field depends on the **effective Auth0 application/client type**: a public Native/PKCE client normally has no client secret, while a confidential client may require one. Do not change an existing public ChatGPT client to confidential just to populate a field. Prefer a separate Gemini Auth0 application for isolated callbacks and access grants, if creating one is necessary. The reported successful connection does **not** establish which client type or secret configuration was used.
6. Click **Copy redirect URI** in Gemini. In Auth0, open **Applications → Applications → [Gemini application] → Settings → Allowed Callback URLs**, add the **exact URI shown by Gemini**, and save. **Do not replace or remove** existing callbacks. Do not invent a fixed Gemini redirect URI or add wildcard callbacks.
7. Grant that Auth0 application **user-delegated** access to the dedicated Multica API and `multica:read` scope, with client-credentials access denied. Verify PKCE/authorization-code settings as appropriate to the client type. Use the same owner subject only if intentional; keep application grants narrow.
8. Return to Gemini, select **Next / Continue**, complete the Auth0 login and consent as the allowed application user. A successful connection should appear in Gemini's Connected Apps.

The **actual callback displayed by Gemini** and the actual Auth0 application settings take precedence over any example in this guide. Gemini's displayed form is evidence of available client-registration options, not evidence that every Auth0 client mode is supported.

## 3. Use and verify the connection

In a Gemini chat, type `@` and select the connected custom app to direct Gemini to the gateway. Suggested read-only smoke prompts:

```text
@Multica List the configured projects and show the observation timestamp.
@Multica List the first 10 Suntory issues with identifier, title and status.
@Multica Get issue THEB-38's current state and active task, and distinguish a snapshot from live push updates.
```

The actual connected-app display name may differ. The gateway's issue-specific tools require an **issue UUID**; if Gemini cannot resolve `THEB-38` directly, first use `list_issues` to obtain its UUID, then `get_issue` or `get_active_task`.

Confirm **tool invocations and returned project-scoped data**, not merely a successful OAuth login or a plausible language-model answer. Compare at least one issue state with Multica itself. The gateway remains **read-only**: it cannot assign an agent, post a comment, start a Run, change issue state or subscribe to WebSocket/notification push. An `active-task` read is a point-in-time snapshot.

### Qualification checklist

- [x] **Owner-reported:** Gemini Web custom app connection completed successfully on 2026-12-03, using existing `/mcp/oauth` and Auth0-backed deployment.
- [ ] Independently confirm actual Gemini `tools/list` discovery and `list_projects` result.
- [ ] Confirm `list_issues`, `get_issue` and `get_active_task` on a known issue, including observation timestamps.
- [ ] Test complete comments/Run history and large-response/reference retrieval if exposed by the client.
- [ ] Verify access-token expiry, refresh/reconnect after expiry, and disconnect/revocation behavior.
- [ ] Verify wrong subject, missing scope, wrong audience, and out-of-project issue rejection.
- [ ] Capture sanitized version/response metadata without tokens, user IDs or personal account details.

Connection success alone is **not** a complete live security qualification.

## 4. Troubleshooting

| Symptom | Checks |
| --- | --- |
| No `/devmode` page | This does not establish whether **Connected Apps → Custom apps** is available; use the Connected Apps UI directly. |
| No **Custom apps** entry | Check current account eligibility, personal vs managed account, History setting and feature rollout; do not weaken Worker authentication. |
| Gemini rejects the MCP URL | Use public HTTPS and the exact `/mcp/oauth` path; verify the deployed Worker version and OAuth discovery. |
| Callback URL mismatch | Copy Gemini's **actual** redirect URI; append it to Auth0 **Allowed Callback URLs**, preserving existing ChatGPT entries. |
| OAuth client ID / secret confusion | Client ID comes from the Auth0 application, not the API identifier; public/PKCE clients generally do not have a secret. Check the actual client type rather than inventing credentials. |
| Login succeeds but gateway returns 401 | Inspect JWT issuer/JWKS, `aud` matching `OAUTH_RESOURCE`, token expiry, RS256, pinned `sub`, and whether an **access token** was issued rather than an ID token. |
| Gateway returns 403 | Confirm `multica:read` and user-delegated API grant; verify project/issue scope. |
| Connected but no usable tools | Explicitly select the custom app with `@`, inspect the tool list where available, and compare against a direct authenticated gateway test. |
| Connection stops after a while | Test Auth0 refresh-token grants, offline access, rotation, and reconnect; initial OAuth success does not prove refresh works. |

Safe public discovery checks (no secrets):

```sh
GATEWAY_URL="https://YOUR-WORKER.example"
curl -fsS "$GATEWAY_URL/.well-known/oauth-protected-resource/mcp/oauth" | jq .
# The MCP endpoint must reject unauthenticated tool calls, normally with 401:
curl -sS -i -X POST "$GATEWAY_URL/mcp/oauth" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

If the Worker is not configured, see [README diagnostics](../README.md#configuration-diagnostics). Never paste live OAuth authorization codes, JWTs, Client Secrets, PATs or the `MCP_ACCESS_TOKEN` into issue comments.

## 5. Security and operating boundaries

- Treat Gemini as a separate OAuth client: ideally give it a distinct Auth0 application and callback allowlist, but reuse the **same dedicated API resource** and scoped gateway.
- The Worker validates OAuth tokens locally and holds the upstream Multica PAT privately. No additional KV, D1, R2, custom Gemini proxy, or browser extension is required.
- Read-only gateway scope is intentional. Gemini's broader ability to act via other connected apps does **not** grant write access through this gateway.
- Google warns that custom MCP apps may receive chat or other connected-app context. Avoid unnecessary disclosure; review app permissions and disconnect unused connections.
- Keep client registration, issuer, and Worker resource boundaries explicit; do not disable authentication to make discovery succeed.
- This is a **single-owner experimental deployment**. Public multi-tenant distribution requires separate threat modeling, identity isolation and live tests.

## References

- [Google: Connect & manage custom apps for Gemini Apps](https://support.google.com/gemini/answer/17209137)
- [Google: Use & manage Connected Apps in Gemini](https://support.google.com/gemini/answer/13695044)
- [Multica-MCP: ChatGPT/Auth0 integration](chatgpt-integration.md)
- [Multica-MCP: README and security model](../README.md)

**Evidence provenance:** Google documentation describes the UI and eligibility; the project runbook describes Worker/Auth0 implementation; the successful Gemini connection is **Owner-reported** on 2026-12-03. No secret values or account-specific callback identifiers are reproduced here.
