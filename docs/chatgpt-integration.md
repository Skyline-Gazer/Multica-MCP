# Connect ChatGPT using Auth0

**Status:** v0.3.1 read-only; initial live Auth0/ChatGPT calls qualified in one single-owner deployment on 2026-12-02. This is a reproducible configuration guide, not a promise of account eligibility or a certification of every Auth0 tenant. Provider options and dashboard labels may change. No business data, tenant identifiers, real client IDs, credentials, callback IDs or owner IDs belong in this public repository.

## 1. Architecture and prerequisites

ChatGPT acts as a public OAuth client. Auth0 issues access tokens after user authorization; the Worker validates the token and uses its own Multica PAT for upstream reads. No OAuth token is forwarded to Multica. The gateway does not issue OAuth tokens or host a login page.

- Existing Worker deployed with the four required gateway secrets and valid live REST diagnostics.
- A ChatGPT account whose Plugins interface actually offers Add custom MCP server and OAuth. Check [OpenAI's connection guide][chatgpt] and the actual account UI first. Do not provision an identity service if the connection feature is unavailable.
- Auth0 tenant with an operator-controlled login identity and a dedicated API resource. The tested approach uses a manually registered Native/public client, not DCR or CIMD. No paid feature is intentionally required; check your tenant's current entitlements.
- No anonymous fallback. Do not put static bearer credentials in URLs, client-side code or plugin descriptions.

For examples below, replace `https://gateway.example` and `YOUR_AUTH0_DOMAIN` with your own actual HTTPS Worker origin and Auth0 domain. Preserve exact paths and trailing slashes.

## 2. Create the Auth0 API

Dashboard: **Applications > APIs > Create API**.

| Field | Value |
| --- | --- |
| Name | Multica Gateway |
| Identifier | https://gateway.example/mcp/oauth |
| JWT Profile | Auth0 |
| Signing Algorithm | RS256 |
| Within user-delegated access | Per-app authorization |
| Within client access | No apps allowed |

Identifier is the access-token audience; it must match the MCP resource URL exactly, not the bare Worker origin or /mcp. It must not be shared with an OIDC ID-token client.

After creating the API, add the permission `multica:read` in Permissions. In Settings, set both Token Expiration and Token Expiration For Browser Flows to 900 seconds as a suggested short-lived configuration. The browser lifetime must not exceed the main lifetime. Enable Allow Offline Access if refresh tokens are wanted. Keep RBAC off for this single-owner baseline, or configure user roles/permissions explicitly if enabling it. Do not add write scopes.

The recommended application access policy requires a grant for this specific OAuth application and disallows client-credentials access. See [Auth0 API access policies][policies]. If the dashboard labels differ, the equivalent policies are `require_client_grant` for user access and `deny_all` for client access.

## 3. Tenant settings

Dashboard: **Settings > Advanced > Settings**.

- Resource Parameter Compatibility Profile: ON. Auth0 normally uses audience; this profile allows the RFC 8707 resource parameter when audience is absent. See [Auth0 MCP audience troubleshooting][resource].
- Dynamic Client Registration (DCR): OFF for this dedicated static client.
- Client ID Metadata Document (CIMD) Registration: OFF for this dedicated static client.

Do not disable features already required by unrelated apps in a shared tenant; a dedicated tenant is recommended. Verify the saved setting. No dependence on an RFC 9207 toggle or a particular callback form is assumed.

## 4. Register a public client and grant API access

Dashboard: **Applications > Applications > Create Application**. Name it ChatGPT Multica; select Native. Copy Domain and Client ID from the created application's Settings page.

The expected token endpoint authentication method is none (public client). Auth0 Native applications can hide credential controls; do not change the application type merely to reveal a field. If unsure, inspect the application's effective settings with authorized Auth0 administration tools. Enable Authorization Code with PKCE S256 and Refresh Token grant types; where shown, these are under Settings > Advanced Settings > Grant Types. Use refresh-token rotation and finite lifetimes for refresh grants. Do not enable client credentials or implicit grant for this integration.

Back in **Applications > APIs > Multica Gateway > Application Access**, edit the registered client and grant user-delegated access to `multica:read` only. Keep client access denied. See [Auth0 access policies][policies] and [Native/PKCE guidance][pkce].

A client ID is not a secret. A public client does not need a client secret; do not copy a Multica PAT or gateway bearer into a client secret field.

## 5. Create the application login user

Dashboard: **User Management > Users**. Create a dedicated user in an enabled database connection (for example Username-Password-Authentication), or choose an existing authorized user. Ensure that connection is enabled for the OAuth application. Use a strong unique password, and MFA where available. Copy the full user_id from user details for OAUTH_SUBJECT. The dashboard administrator identity is not automatically a user of your application. Social login may have a different subject even with the same email address. See [Auth0 user identification][identity] and [database connections][database].

## 6. Configure the Worker

Cloudflare Dashboard: Workers & Pages > your Worker > Settings > Variables and Secrets. Keep the original four secrets untouched. Add the following:

| Binding | Value |
| --- | --- |
| ENABLE_OAUTH | false until configuration is complete; then true |
| OAUTH_RESOURCE | https://gateway.example/mcp/oauth |
| OAUTH_ISSUER | Exact issuer from Auth0 discovery, normally https://YOUR_AUTH0_DOMAIN/ |
| OAUTH_JWKS_URL | Exact jwks_uri from discovery, normally https://YOUR_AUTH0_DOMAIN/.well-known/jwks.json |
| OAUTH_SUBJECT | Exact intended user's complete Auth0 user_id; Secret |
| OAUTH_CLIENT_ID | One or more Auth0 application client_ids used by MCP clients, comma-separated (for example ChatGPT and Gemini); Secret is optional |

The gateway currently requires issuer and JWKS URL to use the same HTTPS origin. It pins the owner subject and the OAuth client identity: the access token must carry `azp` and/or `client_id`, and every present value must match one entry in the comma-separated `OAUTH_CLIENT_ID`. List both client IDs when ChatGPT and Gemini use separate Auth0 applications. It validates RS256, issuer, audience, expiry and multica:read scope. Rotate `OAUTH_CLIENT_ID` when the trusted client application changes.

Verify the provider and gateway discovery documents (public metadata only):

```sh
export GATEWAY_URL="https://gateway.example"
export AUTH0_DOMAIN="YOUR_AUTH0_DOMAIN"
curl -fsS "https://$AUTH0_DOMAIN/.well-known/openid-configuration" |
  jq '{issuer,jwks_uri,scopes_supported,grant_types_supported,code_challenge_methods_supported,authorization_response_iss_parameter_supported}'
curl -fsS "$GATEWAY_URL/.well-known/oauth-protected-resource/mcp/oauth" | jq .
curl -sS -i -X POST "$GATEWAY_URL/mcp/oauth" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Expected: matching issuer/resource and read scope in metadata; unauthenticated MCP request returns 401 and a WWW-Authenticate challenge with resource_metadata. Discovery must not expose secrets. Check the actual deployment version using the existing authenticated diagnostics route. OAuth stays disabled if not deliberately enabled.

## 7. Connect ChatGPT and register the exact callback

In ChatGPT's Plugins or Apps settings, choose Add custom MCP server, Server URL, OAuth. Enter your public Worker URL ending in /mcp/oauth, and choose static/pre-registered client credentials if the UI offers that mode. Supply the Auth0 Client ID and leave Client Secret empty for the public client. No-authentication mode is not supported by this gateway.

Copy the exact callback URI displayed in the MCP management page, or, if it is not displayed until authorization, inspect the redirect_uri parameter of the Auth0 authorization request. In Auth0, open **Applications > Applications > ChatGPT Multica > Settings > Allowed Callback URLs** and register that exact URI. Never register an unexpanded placeholder or wildcard. OpenAI documents both the stable `https://chatgpt.com/connector_platform_oauth_redirect` and connection-specific `https://chatgpt.com/connector/oauth/{callback_id}` forms. Selection depends on issuer-identification support and connection history; the actual URI takes precedence. See [OpenAI authentication reference][oauth] and [Auth0 callback troubleshooting][callback].

If the first authorization attempt fails with Callback URL mismatch, correct the allowlist and retry. Complete login as the application user from step 5, not as an unrelated Dashboard administrator. Review and grant the requested read access. Install/enable the resulting plugin, select it in a conversation, and ask for project status. If a tool scan or refresh option is offered, verify the read-only tools are discovered.

## 8. Qualification and troubleshooting

| Symptom | What to check |
| --- | --- |
| token_lifetime_for_web exceeds token_lifetime | Lower browser expiration to at most main expiration; save both. |
| Callback URL mismatch | Exact decoded redirect_uri in allowed callbacks; no wildcard. |
| Wrong email or password | Application user and enabled connection, not Dashboard credentials; reset that user's password if necessary. |
| Audience mismatch | Exact API Identifier, OAUTH_RESOURCE, resource compatibility profile and discovery. |
| OAuth 401 after login | Issuer, signature/JWKS, access token rather than ID token, audience, expiry, exact owner subject. |
| OAuth 403 insufficient_scope | Application access grant and scope in access token; if RBAC enabled, check user permissions. |
| No tools in chat | Complete OAuth first; verify tool scan and plugin selection. Absence of tools alone is not proof of a gateway failure. |
| Authorization expires | Verify offline_access is advertised/requested, API permits offline access, client permits refresh grant and rotation; reconnect if necessary. |

OpenAI recommends checking refresh support and recreating the app if discovery metadata changed and a reconnect does not refresh it; see [connection guide][chatgpt]. Verify renewal by performing an authenticated read after the original access-token lifetime has elapsed without reauthorization. Do not infer renewal from initial login. Disable OAuth or change the pinned owner to cut off this gateway lane; revoking a refresh token alone does not necessarily invalidate existing signed access tokens before expiry.

### Acceptance tests

- [x] Actual deployed ChatGPT connection: list_projects, list_issues with compact TSV, get_active_task for inactive issues (empty arrays), 2026-12-02.
- [x] Automated workerd transport test for bearer and OAuth MCP, signed mock JWKS, read-only discovery, compact TSV, deferred full Markdown and negative credential isolation.
- [ ] Live ChatGPT full Markdown reference issue/redeem, automatic refresh, disconnect/revocation and cross-project negative tests.
- [ ] Populated active-task and upstream pagination completeness.

The first live query establishes read access in one account, not complete security or release qualification. A successful build or mock OAuth token test does not establish a successful authorization-code/refresh exchange. No write/control operations, no R2/KV or duplicated business data.

## 9. Development and other clients

Run `npm install`, `npm test`, `npm run build`, `npm run test:runtime`, `npm run test:mcp-runtime`. The last command exercises the actual built Worker, not a REST-only substitute, using mock external services. Use a feature branch and PR; review CI and bot findings before merge. Do not directly push main or deploy unreviewed code.

If your account lacks remote MCP support, a private ChatGPT Site may be an alternative only when a supported server-side credential binding is available. Do not embed secrets in client scripts or plugin archives. A plugin archive alone is not an authenticated connection.

## Official references

Checked 2026-12-02. The specific gateway configuration and acceptance claims above are based on this project's implementation and observed tests; the linked sources establish provider/client behavior.

[chatgpt]: https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt
[oauth]: https://developers.openai.com/plugins/build/auth
[resource]: https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0
[policies]: https://auth0.com/blog/developers-guide-api-access-policies-auth0/
[pkce]: https://support.auth0.com/center/s/article/Login-failed-PKCE-NOT-ALLOWED-error-after-logging-in-on-a-Native-application
[callback]: https://support.auth0.com/center/s/article/Callback-URL-Mismatch-Error-Is-Not-in-the-List-of-Allowed-Callback-URLs
[identity]: https://auth0.com/docs/manage-users/user-accounts/identify-users
[database]: https://auth0.com/docs/authenticate/database-connections
[refresh]: https://support.auth0.com/center/s/article/Refresh-token-and-session-management

Further reading: [Auth0 refresh token/session management][refresh].
