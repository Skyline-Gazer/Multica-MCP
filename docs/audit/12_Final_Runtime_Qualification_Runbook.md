# Final Runtime Qualification Runbook

Status: Phase A read-only inventory is permitted; Phases B–E are LOCKED_PENDING_OWNER_AUTHORIZATION. No live test, Auth0 change, secret change or deployment has been executed by this runbook.

Prerequisite: PRs #33, #34 and #38 are merged to dev and their files are present. Before runtime execution, complete the dev → main release PR with current-head CI and review.

## Preconditions

- Owner authorization for the runtime stage, including isolated Worker creation and separate production authorization.
- Existing ChatGPT and Gemini Auth0 client IDs: inventory both actual IDs and deduplicate if they share one application. No rotation or reconnect by default.
- Create protected GitHub Environment `live-qualification` with required reviewers and main/dev deployment branch restrictions before adding only `GATEWAY_URL` and `MCP_ACCESS_TOKEN`. Upstream bindings stay on the Worker.
- Disposable, authorized test workspace/project, known in-scope issues, and separately authorized out-of-scope test IDs. No production writes.
- Network reachability and a clean, pinned candidate SHA. Use the lockfile and record the source SHA, build/config identity, Worker name and version, environment and run URLs. Never include credentials in logs, command arguments, repository or public evidence.

## Phase A — read-only inventory

1. Confirm the intended Cloudflare account and read production deployment status and secret **names** using the explicit production Worker name `multica-mcp`; do not change anything.
2. Record the active version ID and deployment ID separately. Record whether the configuration includes the expected OAuth issuer, audience/resource, JWKS, subject and client allowlist.
3. Inventory both existing OAuth clients and their actual resource/callback configuration read-only. Record baseline authenticated calls from both clients if available.
4. Freeze the released candidate SHA after GitHub CI and review. No floating branch checkout is accepted for qualification or release.

## Phase B — isolated candidate qualification

5. Check out the frozen SHA in a clean isolated worktree; run `npm ci`. Before creating any test bindings, generate a separate, untracked Wrangler config in that checkout:

```sh
node --input-type=module -e 'import fs from "node:fs"; const c=JSON.parse(fs.readFileSync("wrangler.jsonc","utf8")); c.name="multica-mcp-qualification"; delete c.routes; delete c.route; delete c.account_id; fs.writeFileSync("wrangler.qualification.jsonc",JSON.stringify(c,null,2)+"\n",{flag:"wx"});'
npx wrangler deploy --config wrangler.qualification.jsonc --dry-run
```

Confirm the explicit target name, account and absence of production routes before any upload. Use only dedicated test bindings: `MULTICA_PAT`, `MULTICA_WORKSPACE_ID`, `MULTICA_PROJECT_ID`, `MCP_ACCESS_TOKEN`. Bootstrap these via an authorized secure input mechanism or a protected, temporary secrets file outside the checkout. If using a secrets file, set permissions 0600, never echo it and remove it after use; confirm all values belong to the test project. The isolated deployment command is `npx wrangler deploy --config wrangler.qualification.jsonc --secrets-file "$QUALIFICATION_SECRETS_FILE"`. Never use bare `wrangler deploy`, production config, production hostname or production credentials in Phase B. Verify the returned Worker name and deployment URL before proceeding. Do not commit the generated config or secret file.

6. Point the protected environment at the qualification Worker and its separate client token. Dispatch `Live Smoke (manual, not matrix qualification)` on the trusted released main/dev ref matching the frozen SHA. Confirm the final retained Actions run head SHA (concurrency keeps only the latest dispatch), intended Worker and version. A local smoke may diagnose faults only: securely export the two client variables into the process environment; the Node script does not source .dev.vars. Do not treat local results as matrix PASS.

7. Execute the following negative-case procedure against the **isolated** Worker. Use a read-only HTTP client with redirects disabled and a bounded timeout. Inject the gateway token privately from the environment; record only HTTP status, sanitized error code, row ID and assertion result. Use the exact route and tool from each matrix row, replacing path placeholders only with authorized fixture IDs. For MCP checks, initialize, send initialized notification, then call the corresponding tool and require JSON-RPC error or tool isError when denied. Never probe guessed foreign IDs or modify production to manufacture a fault.

| Matrix negative condition | Concrete request / assertion |
|---|---|
| Missing or wrong bearer | GET /api/v1/projects or /api/v1/diagnostics without Authorization or with a synthetic wrong bearer; 401, no project data. |
| Browser Origin | GET /api/v1/projects with valid bearer and Origin: https://example.invalid; 403. |
| Invalid UUID | Substitute not-a-uuid for the route's ID; 400. |
| Invalid pagination | GET /api/v1/issues?limit=0 with bearer; 400. For valid paginated queries use bounded limit and offset, verify returned page fields, never infer completeness. |
| Foreign project / issue / nested row / duplicate / child | For each affected row use an authorized second-project fixture or isolated synthetic upstream response containing a foreign record; expect 403, no foreign data. For project path use the known second-project UUID; for issue paths use known second-project issue UUID. |
| Invalid envelope / malformed row / explicit invalid field | Use an isolated controlled upstream fixture returning the specific malformed data for that row; invoke the listed route with the required field selection where applicable; expect 502 and no sensitive payload. Do not corrupt the real upstream. |
| Empty map | Controlled empty map fixture on the corresponding route; 200 with valid empty shape. |
| Secrets or URL credentials absent | Controlled fixture containing synthetic secret markers or credential-bearing URLs in the affected fields; invoke the listed route and tool; assert markers/credentials absent in the returned projection and logs. |
| Tampered/expired reference | Request delivery=reference on an authorized issue route, redeem the returned relative URL once, then alter a signed payload/signature character without changing URL shape; expect 400. Wait beyond the issued TTL and redeem the original URL; expect 410. Do not log signed URLs. |
| Bad configuration | Only on a disposable misconfigured Worker with a valid client token, call /api/v1/projects; expect 503, no credential disclosure. Never remove production secrets. |
| Redirect refusal | Only with a controlled isolated upstream redirect fixture, invoke the affected route; expect refusal without forwarding credentials or following the redirect. Never send a real token to an untrusted redirect target. |

For every required matrix row, map the actual request, fixture and assertion to its row ID; record the result. Cases that cannot be executed safely or lack a fixture remain BLOCKED_FIXTURE_REQUIRED, not PASS. The matrix validator is not a test runner, and a successful generic smoke does not cover these row-specific assertions. For acceptance, execute each applicable row through an authorized trusted CI qualification procedure with evidence tied to that row. If no such executor/evidence is available, leave the row NOT_VERIFIED and report the blocker; do not mark qualification complete.

8. Record qualification Worker version separately in the qualification evidence report, along with frozen SHA, configuration identity and CI run URLs. Do not populate the matrix's production `deployment_version` with a test Worker version. Unverified rows stay NOT_VERIFIED.

## Phase C — OAuth qualification (deferred, Owner authorized)

9. Before Phase C, provision the isolated Worker with OAuth settings from the read-only Auth0 inventory: `ENABLE_OAUTH`, `OAUTH_ISSUER`, `OAUTH_JWKS_URL`, `OAUTH_RESOURCE`, `OAUTH_SUBJECT` and `OAUTH_CLIENT_ID` containing both connector IDs. Record the source and authorization for each value, use test values where possible, and confirm no production secret or connector credential reaches the qualification Worker. Then verify both actual client IDs against the candidate configuration. When distinct, the required comma-separated allowlist contains both; if shared, use the single verified ID. Never silently remove an existing authorized connector. Verify issuer, audience, subject, scope and azp/client_id consistency.
10. Perform authenticated read-only requests from each ChatGPT and Gemini connector against the isolated candidate via authorized test sessions. Record client-specific outcomes; discovery and static bearer smoke alone do not prove OAuth compatibility.
11. Verify refresh and revocation with a dedicated disposable OAuth session. Never revoke existing production connector sessions. Distinguish refresh-token revocation from validity of an already issued JWT. Missing or incomplete OAuth evidence is BLOCKED; no production release.
12. Do not modify existing tenant policies, callbacks, grants or connector registration without specific Owner authorization.

## Phase D — production (separately authorized)

13. Acquire an exclusive production deployment lock **before** reading the rollback baseline or changing secrets. The lock must be verifiable, not an oral agreement: use the protected production environment's required reviewers and deployment branch restriction plus a single deployment concurrency group, and record the lock holder, start time, target Worker, active version ID and deployment ID in the release issue. Confirm no other deployment is in progress and that every authorized deployer acknowledges the lock. There is no Cloudflare-native deployment lock; if these controls cannot be verified, runtime is BLOCKED. Keep the lock through configuration, deploy, smoke, possible rollback and verification. Re-read active version/deployment and record the exact rollback version ID, existing config baseline, and tested rollback procedure. Stop on concurrent changes or inability to restore the baseline. A secret update can itself immediately deploy a version (see [Cloudflare Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/)); treat it as production deployment, not harmless preparation.
14. Confirm the qualified source SHA, dependency lockfile/build identity, and approved production target. Use that exact source/artifact, not a newer checkout. Confirm both authorized connector IDs are included in the production `OAUTH_CLIENT_ID` allowlist (one unique ID only if shared). Preserve other production bindings. Any configuration change must be authorized and included in the locked deployment/rollback plan; prefer staging configuration in the candidate version rather than an untracked immediate secret deployment. Stop if qualified code/config or rollback capability cannot be verified.
15. From the frozen, clean checkout, deploy only to the explicitly confirmed production Worker using the production config, with approved production bindings; record the new version ID and deployment ID. Re-read active version. Never use the qualification config here.
16. Dispatch the protected Live Smoke workflow on the same trusted SHA with the production gateway URL and client token. Record the run URL and confirm success, then perform the required read-only regression and authenticated requests from both existing OAuth connectors. Verify the tested active version before and after checks. Separate local diagnostics from authoritative GitHub Actions evidence.
17. Any failed, missing, interrupted, inconclusive or timed-out required smoke/regression result, or unverified deployment, is a release failure. While holding the lock, first verify the active deployment is the one created by this operation. Roll back to the exact recorded prior production **version ID** with `npx wrangler rollback "$PREVIOUS_PRODUCTION_VERSION_ID" --name multica-mcp`; verify restored active version and existing connector health, document the result, and restore any configuration not restored by version rollback under the approved plan. If the active deployment changed unexpectedly, do not overwrite another deployment; escalate immediately with evidence and keep release BLOCKED. The lock is process plus detection; re-reading the active deployment is mandatory and takes precedence over the lock record. Establish a responsible recovery operator before deployment so interruptions do not leave an unqualified version active. Release the lock only after verified success or verified recovery.

## Phase E — closeout

18. Record qualification and production versions separately. Update the matrix only for individually verified production rows with repository Actions `live_run_url`, production deployment_version, verified_at, actual verdict and evidence; generic smoke or local tests cannot justify full row PASS. Keep all unexecuted rows NOT_VERIFIED with blockers. Update the final verdict and recalculate coverage from evidence.
19. Strict live alignment may increase only for capability rows meeting every required verified criterion; a successful production smoke alone is not sufficient.

## Stop conditions

- Any production Multica write, unauthorized Auth0 change, credential disclosure or wrong deployment target.
- Missing required authorization, fixtures, evidence, production lock or rollback readiness.
- Missing or incomplete client allowlist; qualification/production version drift; any incomplete required check.
- No production action until the separately authorized runtime stage.
