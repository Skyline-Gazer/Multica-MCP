# Final Runtime Qualification Runbook

Status: Phase A read-only inventory is allowed without the full runtime authorization. Phases B–E are `LOCKED_PENDING_OWNER_AUTHORIZATION`. Nothing in this runbook has been executed.

Prerequisite: PR #33 (smoke) and PR #34 (matrix/workflow) must be merged; this docs-only branch does not contain those files.

## Preconditions

- Owner authorization for the runtime stage.
- Auth0 client IDs for the existing ChatGPT and Gemini connections (read from the Auth0 dashboard; do not rotate/rebuild).
- A protected GitHub Environment `live-qualification` with only `GATEWAY_URL` and `MCP_ACCESS_TOKEN`; create its required reviewers and branch restrictions before adding secrets.
- A disposable Multica test project/workspace for read fixtures (no production writes).
- Qualification Worker bindings: `MULTICA_PAT`, `MULTICA_WORKSPACE_ID`, `MULTICA_PROJECT_ID`, `MCP_ACCESS_TOKEN`.
- Network access to the Worker hostname.

## Phase A — read-only inventory (Agent, no mutations)

1. Read the deployed Worker version/tag (`npx wrangler deployments status`). Record version, tag and timestamp; do not deploy.
2. List secret **names** only (`npx wrangler secret list`); never print values.
3. Confirm `ENABLE_OAUTH`, `OAUTH_ISSUER`, `OAUTH_JWKS_URL`, `OAUTH_RESOURCE`, `OAUTH_SUBJECT`; confirm `OAUTH_CLIENT_ID` is present.
4. Read the Auth0 application/client IDs for ChatGPT and Gemini. Do not change callbacks, grants or policies.

## Phase B — candidate isolation

5. Deploy the candidate to a separate `-qualification` Worker (not production) with a separate test `MULTICA_PAT`, the test `MULTICA_WORKSPACE_ID` and `MULTICA_PROJECT_ID`, and a separate `MCP_ACCESS_TOKEN`.
6. Run `npm run test:live` against the qualification Worker.
7. Run the negative suite from `11_E2E_Qualification_Matrix.tsv` (missing/invalid bearer, foreign project, bad reference, redirect).
8. Record results in the matrix: `live_evidence`, `deployment_version`, `verified_at`, `verdict`, `blocker`.

## Phase C — OAuth qualification (Auth0 dashboard, Owner)

9. Verify ChatGPT OAuth: correct client ID, issuer, audience, subject, scope; confirm `azp`/`client_id` consistency.
10. Verify Gemini OAuth with the second allowed client ID.
11. Verify refresh and revocation using a **dedicated disposable OAuth test session**. Never revoke a refresh token used by an existing ChatGPT or Gemini connection. Distinguish provider-side refresh revocation from unexpired JWT access-token validity.
12. Do not rebuild existing connections unless a test fails and the Owner approves.

## Phase D — production

13. Owner sets `OAUTH_CLIENT_ID` on the production Worker if absent; verify OAuth discovery and `/mcp/oauth` are not 503.
14. Record the currently active version ID. Serialize production: no other deployment may run between deploy, smoke and rollback.
15. Deploy the candidate to production with `npx wrangler deploy`.
16. Run `npm run test:live` against production and a read-only regression (list_projects, list_issues, issue detail, comments, reference redemption).
17. Record the deployed version/tag and smoke result. If smoke fails, run `npx wrangler rollback <recorded-previous-version-id>` (not the default), verify the active version, and record the rollback.

## Phase E — closeout

18. Recompute the coverage table with live evidence; update `11_E2E_Qualification_Matrix.tsv` (including `live_run_url`) and `13_Final_Remediation_Verdict.md`.
19. Only after successful production smoke may strict live alignment increase above 0.

## Stop conditions

- Any write to a production Multica project.
- Any Auth0 tenant/application/callback/grant/policy change without Owner approval.
- Any secret value printed or committed.
- Missing `OAUTH_CLIENT_ID` on production: stop before deploy.
