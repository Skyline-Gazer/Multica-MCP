# E2E Qualification Matrix

`11_E2E_Qualification_Matrix.tsv` is the machine-readable boundary between mock/CI evidence and live evidence.

- One row per operation handler, plus `fetch_resource` and the diagnostics route.
- `ci_evidence` is `MOCK_COVERED`, `TOOL_REGISTERED_ONLY`, `PARTIAL` or `NOT_COVERED`; it never claims live success.
- `live_evidence` is `NOT_VERIFIED` until the protected `live-qualification` environment runs.
- `deployment_version` records the production Worker version observed at audit time (`fe8c0d11`), not the candidate.
- `verdict` is `DEFERRED_OWNER_RUNTIME_CONFIGURATION` until the Owner provides credentials.
- `scripts/validate-e2e-matrix.mjs` fails CI if an operation is missing, a verdict is invalid, a capability ID is unknown, a PASS lacks live fields, or a secret-like value appears.
- `.github/workflows/live-qualification.yml` is manual only, uses a protected environment, and skips the live job when credentials are absent. It must not be triggered by normal PRs.

No live test has been executed for this matrix.
