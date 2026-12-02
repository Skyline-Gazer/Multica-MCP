# ChatGPT integration qualification

Keep the gateway read-only and stateless. Do not publish secrets, unauthenticated MCP routes, or token-bearing URLs.

## Select a supported client lane before provisioning identity infrastructure

- Remote MCP: check the account's actual Plugins > Add custom MCP server availability. OpenAI documents full custom MCP for Business/Enterprise/Edu and read/fetch connections for Pro. Follow the current [connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).
- Personal Sites: [Sites availability](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites) includes Plus and Pro, subject to rollout and policies. [Site-hosted plugins](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites) are a separate route. Build a private Site in Work, expose narrowly scoped MCP tools which call the existing REST gateway server-side. Only proceed if Sites provides a supported server-side secret/credential connection mechanism; never embed the gateway bearer in client-side JS, site files, prompt, or plugin bundle. If it does not, stop and choose a supported authenticated connection. No duplicate business data or storage needed.
- A plugin package alone is not an authenticated remote MCP connection. Do not invent connection IDs.

## Remote MCP runbook

1. Verify current deployed version using authenticated diagnostics, then check the empty active-task regression.
2. Verify the account can add a remote MCP connection before creating an external OAuth tenant.
3. Configure a dedicated OAuth resource, exact issuer, JWKS URL, owner subject and read scope as described in the README. Check PKCE S256, resource audience, actual callback URI, supported client registration mode and refresh/offline access with the provider. No production enablement until configuration is reviewed.
4. With ENABLE_OAUTH=true, unauthenticated POST to /mcp/oauth must return 401 with resource_metadata; discovery must return only public issuer, resource and scope.
5. Connect from the client; verify initialize, tool discovery, list_issues with compact TSV, full comment retrieval via reference, empty active task, scope denial, refresh and disconnect/revocation behavior. Do not use production data as test fixtures.
6. Record the account/client version, observation time and sanitized results; report gaps separately from CI. Never treat successful build as successful login.

## Automated tests

After npm install and npm run build, run npm run test:runtime and npm run test:mcp-runtime. The latter uses the actual built worker in workerd, mock JWKS and mock Multica. It exercises both bearer and OAuth routes and checks auth denial, read-only metadata, protocol initialization, tool listing, compact output, deferred full report and active-task regression. This is a transport regression gate, not an external authorization-server or ChatGPT login test.

## No write authorization

Issue mutation, comments, agent assignment and dispatch are outside this integration gate. Native upstream operations can trigger execution; design and approve a separate write/control contract before adding any mutation tool.
