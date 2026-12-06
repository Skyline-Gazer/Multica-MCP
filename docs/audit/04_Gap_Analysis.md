# Gap Analysis — Official Multica Documentation vs Multica-MCP

Read date: 2026-12-05. Source of truth: `https://multica.ai/docs/zh` with `/docs/en` structural cross-check. No upstream router, handler or controller source was used to establish capability or transport.

## 1. Method and definitions

- **Capability**: one deduplicated user-visible operation or behavior described by an official documentation page section. Capability IDs are stable and appear in `02_Official_Capability_Inventory.tsv`.
- **Applicable read**: a documented read that a personal, self-hosted gateway can expose to an agent or HTTP client. The upstream HTTP contract may be undocumented; that is recorded in the transport columns, not used to exclude the row from the denominator.
- **Documented HTTP transport**: only the auth-tokens page shows HTTP examples (`GET /api/me`, `GET /api/issues`, bearer PAT and `X-Workspace-ID`). Every other capability is `DOCUMENTED_CAPABILITY_TRANSPORT_UNDOCUMENTED`; the gateway's existing routes for them are community mappings and are marked accordingly.
- **Write**: documented mutation. Writes are audited and classified but not exposed by this read-only gateway; they remain `NATIVE_ONLY` pending a bounded per-operation decision.
- **Native only**: the official UI/CLI already provides the capability and a gateway copy adds maintenance without enabling a new client.
- **Out of scope**: UI presentation, desktop/mobile clients, account administration, deployment configuration, daemon-internal protocols, and inbound integration webhooks.

Community gateway features (this project's own MCP transport and OAuth resource server) are excluded from the official capability count and described in section 7.

Counts are recomputable from the TSVs; see `00_Executive_Summary.md` for the formulas.

## 2. Quantified baseline and candidate

| Metric | Historical Baseline `b48e560` | Release Candidate `4baca3b` |
|---|---:|---:|
| Deduplicated official capabilities | 163 | 163 |
| Applicable read capabilities | 71 | 71 |
| Implemented (REST, including partial) | 10 | 45 |
| `ALIGNED_VERIFIED` | 0 | 0 |
| `IMPLEMENTED_UNVERIFIED` | 5 | 5 |
| `PARTIAL` | 7 | 7 |
| `DOCUMENTED_CAPABILITY_TRANSPORT_UNDOCUMENTED` | 0 | 33 |
| Missing | 59 | 26 |
| Native-only | 53 | 53 |
| Out of scope | 39 | 39 |
| Live-verified this round | 0 | 0 |

Verdict counts sum to 71: baseline `5 + 7 + 59`; dev `5 + 7 + 33 + 26`.

Implementation coverage moved from **14.1%** (10/71) to **63.4%** (45/71). Strict verified alignment remains **0%** because no real PAT or OAuth credential was available in this round; mock/CI evidence is not live evidence.

## 3. Domain gaps

| Domain | Capabilities | Applicable reads | Implemented | Missing | Partial | Transport undocumented | Native-only | Out of scope |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| issue | 30 | 20 | 18 | 2 | 3 | 11 | 9 | 1 |
| project | 13 | 8 | 6 | 2 | 1 | 5 | 4 | 1 |
| agent | 11 | 6 | 5 | 1 | 0 | 5 | 3 | 2 |
| skill | 7 | 6 | 5 | 1 | 0 | 5 | 1 | 0 |
| squad | 6 | 4 | 4 | 0 | 0 | 4 | 2 | 0 |
| workflow | 3 | 2 | 2 | 0 | 0 | 2 | 1 | 0 |
| runtime | 10 | 5 | 1 | 4 | 0 | 1 | 3 | 2 |
| run | 4 | 2 | 1 | 1 | 0 | 0 | 2 | 0 |
| analytics | 6 | 6 | 1 | 5 | 1 | 0 | 0 | 0 |
| inbox | 6 | 2 | 1 | 1 | 1 | 0 | 3 | 1 |
| autopilot | 8 | 4 | 0 | 4 | 0 | 0 | 3 | 1 |
| quick-action | 3 | 1 | 0 | 1 | 0 | 0 | 2 | 0 |
| workspace | 14 | 3 | 0 | 3 | 0 | 0 | 3 | 8 |
| auth | 7 | 1 | 1 | 0 | 1 | 0 | 1 | 5 |
| cli | 14 | 0 | 0 | 0 | 0 | 0 | 14 | 0 |
| integration | 11 | 0 | 0 | 0 | 0 | 0 | 0 | 11 |
| mcp | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 2 |
| security | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 5 |
| wakeup | 3 | 1 | 0 | 1 | 0 | 0 | 2 | 0 |

Totals: 163 capabilities, 71 applicable reads, 45 implemented, 26 missing, 7 partial, 33 transport-undocumented, 53 native-only, 39 out-of-scope.

## 4. P0 — correctness, security, compatibility

1. **PR #10 children envelope**: `{data:[…]}` and `{data:{issues:[…]}}` were rejected with 403 even for in-project children. Fixed by unwrapping one envelope level before the per-child project check; cross-project rejection is still tested.
2. **PR #13 project wrapper and compact view**: `{project:{…}}` was passed to compact projection; default compact collection calls used the legacy full path in the runtime check. Fixed, and issue routes keep `invalid_issue_id` while project routes return `invalid_project_id`.
3. **PR #14 unusable reference**: agent task history was advertised, then always failed; `delivery=reference` still issued a signed URL that could never be redeemed. The operation is removed from REST and MCP; the native CLI remains. Squad briefs now unwrap `{briefs:[…]}`.
4. **PR #6 OAuth client isolation**: `OAUTH_CLIENT_ID` is mandatory when OAuth is enabled; every present `azp`/`client_id` claim must match. Deployment and integration docs now state the compatibility requirement.

## 5. P1 — documented core reads already added

Issues: labels, children, timeline, wakeups, system wakeups, metadata, environments, pull requests, duplicates, pinned comments, subscribers, status catalog.
Projects: detail, progress, activity, members, resources.
Agents/Skills/Squads/Workflows: list and detail reads, agent skills/MCP servers/labels, skill files/versions/labels, squad members/briefs, workflow detail.
Runtimes: list.

All of these are `DOCUMENTED_CAPABILITY_TRANSPORT_UNDOCUMENTED`: the product behavior is documented, the HTTP contract is not. They are mock-tested and CI-tested, not live-qualified.

## 6. P2/P3 — not implemented

- **Analytics**: workspace/project/squad/runtime usage and errors. No documented HTTP contract; defer.
- **Autopilots**: list/detail/runs/deliveries. Automation is native-first; control writes stay native.
- **Inbox and subscriptions**: personal notification data and preference writes; privacy review required.
- **Workspace docs**: documented capability with no public HTTP contract; CLI/agent access remains native.
- **Issue search, custom properties, relations graph, saved views**: no documented transport; saved views are UI state.
- **Runtime detail/rate limits/activity**: no documented transport.
- **Run detail/messages**: may contain sensitive tool output; needs a redaction design.

## 7. Native-only, community and out-of-scope

- All writes (create/edit/assign/status/comment/wakeup/autopilot/quick-action) remain native UI/CLI. Assignment, status handoff and comments trigger runs; exposing them requires a per-operation confirmation and idempotency decision. The concrete threats are unintended execution and duplicate runs; current bearer/project controls do not cover them. Cost is one confirmation field and one idempotency key per write route, revisited when a client needs writes.
- Chat integrations, GitHub/self-hosted Git, desktop, mobile, themes, account deletion, sign-in configuration and server environment are deployment or client surfaces, not gateway reads.
- The shared MCP server library and agent MCP binding are secret-bearing configuration; the gateway must not manage them.
- The gateway's own MCP transport and OAuth resource server are **community extensions**, not upstream capabilities. They are excluded from the 163 official capabilities and do not count toward official alignment.

## 8. Remaining uncertainty

- No official page documents a general HTTP API reference; only three endpoint examples are shown. Every additional route is a community mapping whose response shape, pagination and permissions need live qualification.
- No page states a product version, so version-specific behavior cannot be pinned.
- Issue moves during a subresource read remain a best-effort TOCTOU window: the gateway checks the issue before and after the read, but if another actor moves it out and back between those checks, the subresource cannot be proven scoped. The upstream API offers no atomic project-scoped subresource read. This is documented, not hidden.
- `UNKNOWN` was not used for any row: every audited capability has a documentation page and section. Transport absence is recorded explicitly instead of being converted into a negative product claim.
