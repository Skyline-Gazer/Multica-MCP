# CI and E2E Evidence

All CI evidence below is from GitHub Actions on the exact candidate HEAD. Local runs were used only for diagnosis and are not substituted for CI.

## 1. Per-PR CI and review evidence

Each row is the latest candidate HEAD at merge time. Two `test` entries exist because the workflow runs on both `push` and `pull_request` for the same SHA; both succeeded.

| PR | Head SHA | `test` | Devin Review | Sourcery | CodeRabbit | Unresolved threads at merge |
|---:|---|---|---|---|---|---:|
| #6 | `fbef7b30` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514029221/job/145655444394) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514033441/job/145655456403) | success | success | skipped (quota) | 0 |
| #8 | `545a314a` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47331775767/job/145036952987) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47331791198/job/145037002668) | success | success | neutral | 0 |
| #9 | `362dd43f` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514396223/job/145656575121) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514400536/job/145656588739) | success | success | skipped (quota) | 0 |
| #10 | `5da120ae` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514539087/job/145657027335) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514542473/job/145657037542) | success | success | skipped (quota) | 0 |
| #11 | `b40c3028` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514694991/job/145657536074) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514698134/job/145657546915) | success | success | skipped (quota) | 0 |
| #12 | `e7a69d9b` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514873367/job/145658068450) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47514878839/job/145658083298) | success | success | skipped (quota) | 0 |
| #13 | `93414cc9` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47515101540/job/145658763553) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47515105152/job/145658774701) | success | success | skipped (quota) | 0 |
| #14 | `d7e1faaa` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47515330486/job/145659470020) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47515334870/job/145659483269) | success | success | skipped (quota) | 0 |
| #15 | `e762fae2` | [push](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47513884226/job/145655012627) / [PR](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47513888565/job/145655025693) | success | success | neutral | 0 |

Merge commits: #6 `d9aa6aa`, #8 `fd44a20`, #9 `af7c3e4`, #10 `088d8af`, #11 `aa2368b`, #12 `550f29b`, #13 `4b06361`, #14 `73ad7eb`, #15 `464c29a`.

Dev integration candidate: `4baca3b59854467d13c78208d7d2d6c3139ac3dd`; push CI `test` success: https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47523398848/job/145684470113.

## 2. What CI covers

The `test` job runs on Node 24 and executes:

1. `npm ci --no-audit --no-fund` against the committed `package-lock.json`.
2. `npm test` — unit tests for core, REST, delivery, OAuth and references.
3. `node --check src/index.js`.
4. `npm run build` — Wrangler dry-run bundle.
5. `npm run test:runtime` — native `workerd` fetch, workspace header, account/project probe, redirect refusal, active-task projection.
6. `npm run test:mcp-runtime` — built bundle in workerd: Streamable HTTP initialize/tools/list/tools/call, bearer and OAuth lanes, reference issue/redeem without upstream read, compact/full, TSV/MD, project guards, tool annotations.

## 3. End-to-end qualification matrix

| E2E item | Status | Evidence / blocker |
|---|---|---|
| Real Multica PAT | **BLOCKED** | No `.dev.vars`, no repository Actions secrets (`total_count=0`), no environment, no PAT in the environment. |
| Documented REST capabilities (`GET /api/me`, `GET /api/issues`) | **BLOCKED** | Requires the PAT above. Mock and workerd tests pass. |
| MCP Streamable HTTP against a live upstream | **BLOCKED** | Requires PAT; mock transport qualification passes in CI. |
| ChatGPT OAuth | **BLOCKED** | Requires Auth0 tenant, client ID and a live browser consent; no credentials available. |
| Gemini Web OAuth | **BLOCKED** | Same as ChatGPT; historical README claim is not re-verified this round. |
| Standard MCP SDK client | **BLOCKED** | Requires a live gateway credential; protocol is covered by the CI workerd client. |
| External agent access | **BLOCKED** | Same credential blocker. |
| Auth0 claim profile (`iss`, `aud`, `sub`, `azp`/`client_id`, `scope`) | **BLOCKED** | Unit tests cover matching/mismatching claims; no live tenant. |
| Token refresh and revocation | **BLOCKED** | Provider-side; no live tenant. |
| Wrong permission / wrong workspace / wrong project | **PARTIAL** | Project guard, origin denial, wrong subject/audience/scope and missing client claim are unit/runtime tested; live upstream authorization is not. |
| Data formats and large responses | **PARTIAL** | JSON/MD/TXT/TSV, 512 KiB cap, long comments and reference redemption are CI-tested; live large payload not. |
| Backward compatibility | **PARTIAL** | Existing tool names, default full JSON for legacy callers, `invalid_issue_id`, and compact/full behavior are tested. |
| Production deployment smoke | **BLOCKED (network)** | `https://multica-mcp.r7a.workers.dev` returned a TLS handshake failure from this environment for every path; no HTTP status could be observed. This is a test-environment network failure, not a product result. |

## 4. Honest status

- `live_test_status` is `NOT_VERIFIED_NO_CREDENTIALS` for every capability.
- No live PASS is claimed.
- `ALIGNED_VERIFIED` is 0 because live evidence is required by the definition.
- Mock/CI success proves code paths, not upstream compatibility.

A runnable live check is committed at `scripts/live-smoke.mjs` (`npm run test:live`) and the machine-readable boundary is `11_E2E_Qualification_Matrix.tsv` (delivered by PR #34). The manual, protected `Live Smoke` workflow is `.github/workflows/live-qualification.yml`; it was not triggered. It exercises the real gateway with only `GATEWAY_URL` and `MCP_ACCESS_TOKEN`: diagnostics, REST/MCP list parity, MCP initialize/initialized/tools-list, read-only `tools/call` operations and reference redemption. Without credentials it fails with `LIVE_SMOKE_BLOCKED` and prints no secret values.

To unblock the smoke, the Owner must provide one of:

1. A protected CI environment with only `GATEWAY_URL` and `MCP_ACCESS_TOKEN`; or
2. For operator diagnosis only, securely export `GATEWAY_URL` and `MCP_ACCESS_TOKEN` into the process environment before `npm run test:live`. The Node script does not load `.dev.vars`. Do not type a literal token into shell history, enable tracing, or print the environment. Local diagnosis is not acceptance evidence.

The upstream `MULTICA_PAT`, workspace ID and project ID belong only on the Worker; do not put them in CI.

Prerequisite: PRs #33 and #34 are merged into dev and their smoke, matrix and workflow files are present in this integration branch. Use the protected workflow and the current [runtime runbook](12_Final_Runtime_Qualification_Runbook.md) for final qualification; this historical evidence is not a current live PASS.
