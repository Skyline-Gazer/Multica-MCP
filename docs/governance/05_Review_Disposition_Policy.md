# Review Disposition Policy

Status: active policy, 2026-12-07. Owner decision OD-RI-05.

This policy replaces the rejected mandatory `workflow_run` semantic Review
Closure Gate. It keeps governance proportionate to a single-owner repository
and relies on native GitHub controls plus concise, verifiable evidence.

## Required engineering gate

The authoritative merge gate is the active native ruleset:

- a pull request is required;
- the cloud CI check `test` must pass on the current head;
- the base must be current (`strict_required_status_checks_policy`);
- every review thread must be resolved;
- force-push and deletion are blocked;
- there are no bypass actors.

Cloud CI is the engineering quality gate. `review-closure` remains an advisory
structural check: it rejects a stale head, an unresolved thread, or a thread
opened while the check is running, and reports review-bot states. It is not a
required check and must not be described as an independent trust boundary.

## Advisory reviewers

Devin Review, Sourcery and CodeRabbit are advisory independent reviewers.
Their actual state is recorded on the current head:

- `success` is review evidence;
- `pending`, `skipped`, `neutral`, rate-limited, or missing is **not** PASS;
- an unavailable service does not by itself block a merge, but it cannot be
  counted as review acceptance.

When advisory review is unavailable, use a distinct independent free reviewer
(for example, a separate zero-cost review agent) against the final head. Record
the unavailable service, its actual state, the replacement reviewer and the
final-head evidence. No paid review service, paid inference, or quota
circumvention is permitted.

## Disposition of actionable findings

Every actionable finding requires an explicit, recorded disposition before its
thread is resolved. Resolution alone is not acceptance.

| Disposition | Requirement |
| --- | --- |
| `FIXED` | The fix commit and regression evidence are linked. |
| `FALSE_POSITIVE` | The concrete evidence showing the claim does not apply is linked. |
| `CONFLICTING_GUIDANCE` | The conflict is stated and the Owner adjudicates which instruction governs. |
| `ACCEPTED_LIMITATION` | The limitation, impact and scope are stated and the Owner accepts them. |
| `DEFERRED` | The finding is linked to an Owner-approved destination with a reason. |

A finding may be deduplicated only by explicit reference to the finding that
carries the disposition. Duplicated findings are not silently collapsed.

Skipped, rate-limited, or missing bot results never establish a disposition.
Owner exceptions require a waiver comment that names the finding, the scope and
the reason.

## Evidence

Keep evidence concise and tied to the exact head:

- candidate and base commit SHAs;
- required CI run URL and result;
- advisory review states and any fallback review evidence;
- unresolved-thread count;
- for each actionable finding, the disposition and its evidence.

Do not infer acknowledgement from a green status, a resolved flag, or a bot
badge. Do not claim a merge met a semantic gate that was not enforced.

## Not implemented

- No privileged `workflow_run` review enforcement.
- No mandatory semantic ACK parser or fixed acknowledgement tokens.
- No custom required commit-status publisher.
- No permanent monitoring service or policy engine.
- No new required check and no Ruleset change; Ruleset changes remain separately
  locked.
