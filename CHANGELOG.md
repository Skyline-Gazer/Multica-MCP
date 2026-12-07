# Changelog

All notable changes to this project are recorded here. This is an experimental,
self-hosted, read-only gateway; a version entry does not imply production
support or a published GitHub Release.

## [0.3.1] - 2026-12-07

First tracked release record. No Git tag or GitHub Release was created or moved
as part of this record.

### Included

- Read-only REST gateway for a single configured Multica workspace and project,
  with compact/full views, JSON/Markdown/TXT/TSV formats, inline/reference
  delivery and an OpenAPI description.
- Optional MCP Streamable HTTP transport over the same read-only core, with
  session/protocol negotiation and `fetch_resource` reference redemption.
- Optional external OAuth resource-server mode for `/mcp/oauth`, with
  issuer/audience/subject and configured-client checks; write tools remain
  disabled.
- Fail-closed configuration and scope checks; bounded responses; known
  credential-field and configured-secret redaction. Compact projections reject
  unsupported primary shapes, though some derived previews fall back to an
  empty object. Full-view payloads are largely passed through, but list
  responses still pass endpoint-specific envelope checks.
- Consolidated qualification harness: shared client, operation-specific
  ordering, bounded stable comparisons, REST issue-list pagination contract,
  controlled-negative runtime checks and signed-reference expiry verification.

### Qualification

- Matrix Qualification run
  [47663845405](https://github.com/Skyline-Gazer/Multica-MCP/actions/runs/47663845405)
  on `main` `f24bdca0`: aggregate `PASS`, REST 43/43, MCP 42/42,
  `problems: []`; negative 8/8; controlled negative 10/10; expired reference
  NEG-09 PASS after a 900 s TTL.
- Scope: dedicated qualification Worker and recorded fixtures. Not production
  acceptance.

### Changed in this closeout

- Aligned the `package-lock.json` root Node engine requirement with
  `package.json` (`>=22.18.0`).
- Updated README qualification claims to cite the isolated run and its limits.
- Added this changelog and the v0.3.1 release record.

### Known limitations

- Production deployment, Auth0, secrets, connectors and production routes remain
  locked.
- OAuth refresh/revocation, populated active-task behavior, other-client
  interoperability and upstream pagination edge semantics remain unqualified.
- Pagination for list endpoints other than `list_issues` remains unqualified.
  Those catalog responses report that the upstream ignores `limit` and `offset`,
  so successive page requests can return repeated results.
- The pagination contract runs over REST only; MCP issue-list offset handling
  and comment-thread structure/completeness remain unqualified.
- Workspace catalog reads (`list_agents`, `list_skills`, `list_workflows`,
  `list_runtimes`, `list_squads`, `list_issue_statuses`) are workspace-wide and
  are not filtered by the configured project.
- Qualification harness hardening is tracked in
  [#57](https://github.com/Skyline-Gazer/Multica-MCP/issues/57); the semantic
  review-closure incident is tracked in
  [#58](https://github.com/Skyline-Gazer/Multica-MCP/issues/58).
- Deferred product work remains in
  [#2](https://github.com/Skyline-Gazer/Multica-MCP/issues/2) and
  [#4](https://github.com/Skyline-Gazer/Multica-MCP/issues/4).
