# Multica Official API — Read Capability Inventory (initial evidence baseline)
> **HISTORICAL MATERIAL (2026-12-05).** This inventory was derived from upstream router source and is **not** an official-documentation audit. It must not be used to compute official capability alignment or to justify new endpoints. The authoritative register, inventory and matrices live in [`docs/audit/`](../audit/00_Executive_Summary.md). Retained only as investigation history.

Source: [multica-ai/multica server/cmd/server/router.go](https://github.com/multica-ai/multica/blob/main/server/cmd/server/router.go), blob SHA `aafd2daab8f5933d67c8b8ec299b074ba83b517d`, inspected 2026-12-04.

**Evidence level:** Router registration verified; handler input/output, PAT support, security boundaries, upstream response shape and production compatibility **NOT verified**. A route existing does not make it a supported public PAT API.

| Domain | Confirmed GET route families | Adapter work / qualification |
|---|---|---|
| Issues | /api/issues, /search, /children, /grouped, /unread, /subscribed, /pull-requests; /{id}, /comments, /pinned-comments, /timeline, /workflow-handoff, /subscribers, /wakeups, /wakeups/{wakeupID}/runs, /system-wakeups, /active-task, /task-runs, /usage, /attachments, /children, /duplicates, /labels, /metadata, /environments, /environment-commands/{commandId}, /pull-requests | Base implemented; PRs #9/#10/#12 partial. Validate query params and envelopes. |
| Projects | /api/projects, /search, /{id}, /{id}/progress, /activity, /members, /subscription, /resources | PR #13 partial; scope project UUID; /private requires human actor and is excluded. |
| Agents | /api/agents, /{id}, /apps, /tasks, /skills, /labels, /mcp-servers | PR #11/#14 partial. /env explicitly excluded (secrets). Agent task history blocked pending project scoping. |
| Skills | /api/skills, /search, /{id}, /labels, /files, /versions, /versions/{version} | PR #11/#14 partial; version parameter requires validation. |
| Workflows and status | /api/issue-workflows, /{id}; /api/issue-statuses | PR #11/#14 partial. |
| Squads | /api/squads, /involved, /{id}, /members, /members/status, /briefs | PR #11/#14 partial. |
| Runtimes | /api/runtimes, /{runtimeId}/usage, /usage/by-agent, /usage/by-hour, /rate-limits, /activity, /update, /update/{updateId}, /models/{requestId}, /local-skills/{requestId}, /local-skills/import/{requestId} | List partial; details pending. |
| Docs | /api/docs, /search, /{id}, /versions, /versions/{number}, /task-runs, /comments | Missing; document authorization and privacy required. |
| Autopilots | /api/autopilots, /cron-preview, /usage, /{id}, /runs, /runs/{runId}, /deliveries, /deliveries/{deliveryId} | Missing. |
| Dashboard | /api/dashboard/usage/daily, /usage/by-agent, /usage/by-squad, /agent-runtime, /squad-runtime, /runtime/daily, /failures/daily, /failures/by-agent, /failures/by-squad | Missing; optional project_id filtering requires handler verification. |
| Labels/properties/actions | /api/labels, /{id}; /api/properties, /{id}; /api/quick-actions | Missing. |
| Views | /api/issue-views, /{id}, /issues; /api/pins | Missing; some require trigger identity. |
| Workspace | /api/workspaces and workspace detail members/features/runtime-profiles/mcp-servers/plugins | Missing; sensitive identity and configuration, require policy. |
| Chats/inbox/apps | /api/chat/sessions, /api/inbox, /api/apps | Not automatically in scope: private messages and user-context data. |
| Daemon | /api/daemon/... | **Excluded** from cloud PAT read parity until separate daemon authentication protocol analysis. |

## Mandatory qualification before marking any operation verified

1. Inspect handler implementation for method, query/path validation, actor permissions and response JSON shape.
2. Classify route: public PAT-supported, human-only, agent/task-token-only, internal UI, daemon-only, or unknown.
3. Define project/workspace scope, redaction and cross-project leakage tests.
4. Add realistic handler-contract fixtures, negative auth/shape tests, and REST/MCP smoke.
5. Run CI and actual read-only PAT probe with sanitized response; record outcome, not credentials.
6. Mark each operation as router-confirmed / handler-qualified / mock-tested / live-PAT-verified. **Never conflate these states.**

## Existing PRs

- #9 wakeups; #10 issue relations; #11 catalogs; #12 issue evidence; #13 project details; #14 agent/skill/squad details. They were authored before this matrix and require retrospective contract validation. None should be merged on the strength of router registration alone.

## Immediate defects to resolve

- #14 agent task history may expose other projects; fail-closed pending filter design.
- #13/#14 compact response envelopes and path matching had review findings; re-test all variants.
- PR #11 list envelope and PAT compatibility remain unqualified.
- Route inventory is an **initial** map, not yet exhaustive at the individual endpoint/handler level; track remaining route families, including nested paths and special actor requirements.
