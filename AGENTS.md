# AGENTS.md — Project positioning and engineering principles

## Product identity (Owner decision, 2026-12-04)

Multica-MCP is a **self-hosted, personal-use, single-owner-first** community integration gateway for Multica. It is not a multi-tenant SaaS, an enterprise identity platform, or a replacement for Multica's native orchestration control plane.

**Product capability and usability come first.** Security must be proportionate to this deployment model and to actual threats. Do not block useful read parity, personal automation, or controlled write capabilities with speculative enterprise compliance requirements.

## Engineering decision rules

1. **Native-first, small footprint.** Expose useful official Multica API/CLI capabilities through explicit scoped REST/MCP interfaces. Do not build a second scheduler, state database, or unnecessary distributed infrastructure.
2. **Personal deployment defaults.** Assume the owner controls the Cloudflare Worker, upstream PAT, Auth0 tenant (if used), and project scope. Keep setup understandable and inexpensive; no mandatory paid Auth0 plan, KV, R2, D1, Durable Objects, complex RBAC, organization provisioning, or multi-tenant administration unless a real feature requires it.
3. **Proportionate security.** Protect upstream credentials, validate authentication, enforce configured project/workspace boundaries, avoid accidental secret disclosure, and prevent unauthorized writes. These are baseline safeguards, not optional. Prefer simple allowlists, bounded responses and fail-closed behavior on authentication failures over elaborate policy engines.
4. **No security-driven scope creep.** Every proposed security control must state the concrete threat, expected impact, implementation/maintenance cost, and why existing controls are insufficient. Defer features that primarily address hypothetical multi-tenant or enterprise scenarios.
5. **Read parity before write expansion.** Align practical read-only capabilities with official Multica endpoints, verifying actual PAT permissions and sensitive fields. Do not treat existence of a server GET route as evidence of usable personal API access.
6. **Writes remain deliberate.** When enabled, use minimal scopes and explicit confirmation/authorization for consequential actions. Keep Owner approval for production deployment and GitHub merges. No broad arbitrary upstream proxy.
7. **Evidence over assumptions.** Validate claims against upstream source/docs and tests. State unsupported, unverified, or permission-denied distinctly. Avoid presenting a partial page as a complete snapshot.
8. **Small, reviewable PRs.** Isolate security, read API, write API and deployment changes. Wait for CI/review comments, address findings, and never merge or deploy without Owner authorization. Advisory review bots are evidence, not gates: skipped, rate-limited or missing results are not PASS; every actionable finding needs a recorded disposition; use a distinct independent free reviewer when an advisory service is unavailable, with Owner adjudication for exceptions.

## Security decision examples

- **Do:** protect PATs as Worker secrets; check OAuth token issuer/audience/subject and configured client identity where supported; reject cross-project access; redact credential-bearing fields.
- **Do not automatically require:** multi-user RBAC, organization audit infrastructure, enterprise SSO, multi-tenant client registries, paid storage, persistent event buses or manual approvals for harmless reads.
- **Compatibility matters:** changes that require new Auth0 token claims or configuration must be verified against the actual personal deployment and documented before release. A security PR must not silently break a working connection.

## Current work

- Read parity: #7; Suntory evidence/readback case: #5.
- OAuth security hardening: #4 / PR #6; assess with personal-deployment threat model and compatibility, not enterprise requirements.
- Native events: #2, deferred unless upstream support and real personal-use benefit justify it.
