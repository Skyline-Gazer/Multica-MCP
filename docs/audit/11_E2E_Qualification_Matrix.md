# E2E Qualification Matrix

`11_E2E_Qualification_Matrix.tsv` is the machine-readable boundary between mock/CI evidence and live evidence.

- One row per operation handler, plus `fetch_resource` and the diagnostics route.
- `ci_evidence` is `MOCK_COVERED`, `TOOL_REGISTERED_ONLY`, `PARTIAL` or `NOT_COVERED`; it never claims live success.
- `live_evidence` is `NOT_VERIFIED` until the protected `live-qualification` environment runs. A `PASS` also requires `live_run_url` pointing at this repository's Actions run.
- `deployment_version` records the production Worker version observed at audit time (`51b90035c8df440c81db049cd37c43b7`, from `08_Release_and_Deployment.md`), not the candidate. The earlier `fe8c0d11` reference was a deployment identifier, not the production version.
- `verdict` is `DEFERRED_OWNER_RUNTIME_CONFIGURATION` until the Owner provides credentials.
- `scripts/validate-e2e-matrix.mjs` fails CI if an operation or route is stale/missing, a verdict is invalid, a capability ID is unknown, a `MOCK_COVERED` row has no existing `test_ref`, a PASS lacks live fields, or a secret-like value appears (including a raw 64-hex token).
- `.github/workflows/live-qualification.yml` is a manual **smoke**, not matrix qualification. It only runs from `main`/`dev`, uses the protected environment, and fails explicitly with `LIVE_SMOKE_BLOCKED` when credentials are absent. It does not update this matrix; a successful smoke leaves rows `NOT_VERIFIED` until the Owner records per-row evidence from an actual run.
- The validator checks structure, not execution provenance. A manually typed `PASS` is still a review responsibility; the protected workflow and run URL belong in the PR evidence.

No live test has been executed for this matrix.
