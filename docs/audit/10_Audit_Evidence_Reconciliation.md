# Audit Evidence Reconciliation

Date: 2026-12-05. This document fixes counting-unit and labeling ambiguities in `00`–`09`. It does not redo the official documentation audit.

## Labels

| Label | Meaning | SHA / version |
|---|---|---|
| Historical Baseline | Last `main` before the read-parity work | `b48e560ac921f37d2a62cac0ef287bd4a34e34ff` |
| Release Candidate | Frozen code candidate reviewed for release | `4baca3b59854467d13c78208d7d2d6c3139ac3dd` |
| Current Main | Repository `main` after the release/docs merges | `073d68a8bc6870be5f9cd065c9c14f18e968ff14` |
| Deployed Production | Running Worker version observed through Wrangler | version `51b90035c8df440c81db049cd37c43b7`; Git commit not linked |

`Current Main` contains the same code as the Release Candidate plus docs-only merges. `Deployed Production` is older than both and is not evidence for the new code.

## Counting units

| Unit | Count | Definition |
|---|---:|---|
| Official capabilities | 163 | Deduplicated rows in `02_Official_Capability_Inventory.tsv` |
| Applicable read capabilities | 71 | `gateway_applicability=APPLICABLE_READ` |
| Implemented capability rows | 45 | applicable rows with `rest_support=YES` |
| Missing capability rows | 26 | applicable rows with `rest_support=NO` |
| Operation handlers | 41 | keys in `src/core.js` `operations` |
| MCP tools | 42 | 41 operation tools + `fetch_resource` |
| E2E matrix rows | 43 | 41 operations + `fetch_resource` + diagnostics route |
| REST routes | 44 | 42 registered paths in `src/rest.js` (including `/api/v1/project-snapshot`) + `/api/v1/resources/{reference}` + `/api/v1/diagnostics` |

45 capability rows do not equal 41 operations. The mapping is:

- 45 capability rows = 44 operation-backed capabilities + `AUTH-03` (diagnostics).
- 3 of the 44 operation-backed capabilities share a handler with another capability row:
  - `RUN-01` shares `get_issue_runs` with `ISS-15`.
  - `INB-04` shares `get_issue_subscribers` with `ISS-24`.
  - `ANL-06` shares `get_issue_usage` with `ISS-16`.
- 44 − 3 = 41 operations; + 1 diagnostics route = 42 unique handlers.

No tool count, route count, capability count or test count is interchangeable with another.

## Verdict arithmetic

Release Candidate (71 applicable rows):

`IMPLEMENTED_UNVERIFIED 5 + PARTIAL 7 + DOCUMENTED_CAPABILITY_TRANSPORT_UNDOCUMENTED 33 + MISSING 26 = 71`

`IMPLEMENTED_UNVERIFIED + PARTIAL + TRANSPORT_UNDOCUMENTED = 45` implemented rows.

Strict `ALIGNED_VERIFIED` remains **0**. `PARTIAL` is not counted as strict alignment.

## Coverage definitions

| Measure | Result | Denominator / unit |
|---|---:|---|
| Implementation coverage | 45/71 = 63.4% | applicable capability rows |
| Strict live alignment | 0/71 = 0% | all applicable capability rows (none has live evidence) |
| Documented HTTP transport coverage | 2/71 = 2.8% | applicable rows with a documented HTTP example |
| CI registration/probe evidence among implemented capability rows | 45/45 = 100% | `PASS_ON_DEV`; 44 operation-backed rows + AUTH-03 diagnostics |
| CI MCP tool-registration among implemented operation-backed capability rows | 44/44 = 100% | 44 capability rows map to 41 registered operation tools; excludes diagnostics |
| CI MCP tool-registration among all applicable capability rows | 44/71 = 62.0% | all applicable rows; excludes diagnostics from numerator |
| CI diagnostics route evidence | 1/1 | AUTH-03; REST probe, not an MCP tool |
| Rows with a referenced test file | 25/43 = 58.1% | E2E rows marked `MOCK_COVERED`; this is not per-row behavior proof |
| Tool-registration-only rows | 18/43 = 41.9% | E2E matrix rows marked `TOOL_REGISTERED_ONLY` |
| Live-verified rows | 0/43 = 0% | E2E matrix rows |

`PASS_ON_DEV` records CI evidence for the operation-backed capability or diagnostic probe; it does **not** mean the upstream response shape or permission model is verified. These are capability rows, not distinct tools. The 42 MCP tools include `fetch_resource`, which is gateway-specific.

## Historical baseline

`10/71 = 14.1%` is the Historical Baseline only. It is not Current Main's coverage. Current Main is `45/71 = 63.4%` implementation coverage, still `0/71` strict live alignment.

## Production identifiers

- Worker version observed: `51b90035c8df440c81db049cd37c43b7` (Wrangler deployments status).
- Version tag / Git commit: not linked by the deployment record.
- Repository Release Candidate: `4baca3b`.
- Current Main: `073d68a`.
These identifiers are recorded separately and are not interchangeable.

## Review status wording

- Historical PR #23: `test` success, Devin pass, Sourcery pass; CodeRabbit skipped for quota. The skip was never counted as PASS.
- Current remediation PRs (#33, #34, #36): review status is read per latest head; pending/skipped is not PASS.
- Live E2E: `NOT_VERIFIED` until the protected runtime qualification runs.

## Corrections applied

- Renamed the old `main`/`dev` comparison to Historical Baseline / Release Candidate / Current Main.
- Kept 14.1% attached to Historical Baseline only.
- Explained 45 capabilities vs 41 operations vs 42 MCP tools vs 43 matrix rows.
- Separated implementation, CI-registration, behavior-mock, documented-transport and live-alignment coverage.
- Separated Worker version, version tag, candidate SHA and main SHA.
- Did not raise strict alignment without live evidence.
