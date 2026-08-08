# Phase 0 Research: Escalation Timer

## R1 — Sweep mechanism and interval

**Decision**: A `@nestjs/schedule` `@Cron` job (`EscalationSweepService`), same primitive as feature 040's `SelfMonReconcileService` and feature 025's `provisional-sweep.service.ts`, ticking every **60 seconds**.

**Rationale**: `@nestjs/schedule` is already an adopted dependency (Principle I — no new package). A 60s interval keeps SC-001's "escalates within one sweep interval of the timeout elapsing" tight relative to the default 5-minute timeout (worst case: escalation is ~1 minute late, i.e. ~20% of the default window) while remaining cheap: each tick does one RLS-safe tenant-enumeration query (R2) plus, only for tenants with something outstanding, a bounded per-incident timeline read. This mirrors feature 040's reconcile interval order-of-magnitude (15 min there, but that sweep is a retrospective *gap-detection* safety net over a slow-moving CloudWatch history API; this sweep is the *primary* mechanism driving a fast, minutes-scale user-facing loop, so a much tighter interval is required and justified).

**Alternatives considered**:
- *Per-incident in-process timer (`setTimeout`)* — rejected outright: does not survive a restart, and is actively wrong under Landfall's multi-replica requirement (Principle III) — the replica that received the original page might not be the one running when the timer would fire, and two replicas each running their own timer would double-escalate.
- *A distributed job scheduler / delayed-queue product (e.g., a Redis-backed delay queue)* — rejected as unjustified new infrastructure for this feature: the existing reconcile-sweep pattern already solves "idempotent periodic tenant-scoped work safe across replicas" for three prior features (040, 025, 030); introducing a second general mechanism duplicates capability Principle I already asks to avoid re-evaluating without cause.
- *Longer interval (5 min, matching the default timeout)* — rejected: it would make the *worst-case* escalation delay equal to the entire default timeout, so SC-001's "within one sweep interval" bound would be meaningless for orgs that configure a shorter timeout (the story's edge cases explicitly cover an admin lowering the timeout mid-incident).

## R2 — RLS-safe cross-tenant enumeration for the sweep

**Decision**: A new `SECURITY DEFINER` Postgres function, `landfall_list_oncall_escalation_tenant_ids()`, mirroring migration `0012`'s `landfall_list_slo_tenant_ids` and (per CLAUDE.md) `051`'s `landfall_list_expiring_voice_recording_tenant_ids` — it runs as the migration owner (bypassing `FORCE ROW LEVEL SECURITY`) but returns **only tenant ids that currently have at least one OPEN incident with an outstanding (unacknowledged, unjoined) page**, never row data. The sweep then re-enters ordinary `withTenant`-scoped RLS per tenant id to do the real timeline read and any write.

**Rationale**: This is the exact, already-proven shape for "the least-privilege `landfall_app` role needs to discover *which* tenants to look at, without a bare cross-tenant read silently returning zero rows under `FORCE RLS`" (the failure mode migration `0012` itself was created to fix). Reusing the identical pattern is a direct precedent match, not a new design.

**Alternatives considered**:
- *Grant the sweep's DB role bypass-RLS / superuser access* — rejected: exactly the anti-pattern Principle II is designed to prevent; a bug in the sweep's own query would then have unrestricted cross-tenant read/write reach instead of being scoped one tenant at a time by `withTenant`.
- *Enumerate ALL tenants every tick and let RLS silently filter* — rejected: this is the failure mode the `0012` postmortem already identified — under `FORCE RLS` with the `landfall_app` role and no tenant context set, a naive cross-tenant read returns **zero** rows, not all rows, so "enumerate everyone" would silently sweep nobody.

## R3 — Where the "outstanding page" and "exhausted round" derivation lives

**Decision**: Two pure functions in `libs/oncall/src/escalation-sweep.ts`: `outstandingPages(timelineSnapshot, config, now)` → rounds past timeout with no ack/join, and `isExhausted(round, chainLength)` → whether every level has been tried. Both take already-fetched timeline events and config as plain data (no I/O), consistent with `join-state.ts`/`paging.ts`'s existing "pure projection, framework-free" convention in this lib.

**Rationale**: Keeps the correctness-critical logic (what counts as "past timeout", what counts as "exhausted") exhaustively unit-testable via fixtures with no Testcontainers, the same testing shape `libs/oncall/test/join-state.spec.ts` and `paging.spec.ts` already use. `now` is passed in explicitly (never read from `Date.now()` inside the pure function) so tests can exercise exact-boundary and just-past-boundary timing deterministically.

**Alternatives considered**: Computing timeout/exhaustion inline inside `EscalationSweepService` (the NestJS service) was rejected — it would force every edge case in the spec (race with a late ack, mid-incident timeout reconfiguration, overlapping ticks) to be tested only through the slower Testcontainers integration suite, and would mix I/O with the actual decision logic the spec's acceptance scenarios are about.

## R4 — Escalation-level idempotency key

**Decision**: Extend `libs/oncall/src/paging.ts` with `escalationIdempotencyKey(incidentId, responderId, resolutionSeq, level)`, which is `${pagingIdempotencyKey(incidentId, responderId, resolutionSeq)}:L${level}`.

**Rationale**: Reuses the existing, already-tested `pagingIdempotencyKey` rather than inventing a parallel scheme (per repo convention of extending existing primitives — see CLAUDE.md's 048/055 entries doing exactly this for their own event/idempotency extensions). Appending the level as a suffix keeps one escalation page per (incident, responder, round, level) unique even if the *same* responder is (unusually) present at two different fallback-list levels, and keeps the key format grep-discoverable as a paging-key superset.

**Alternatives considered**: A level-only key (`incidentId:resolutionSeq:level`, dropping responderId) was rejected — it would collapse two different responders escalated-to at the same level of two different rounds into a false collision if `resolutionSeq` were ever reused (it is not, per feature 028, but keeping responderId in the key costs nothing and removes the dependency on that invariant holding forever).

## R5 — Reading story #211's standing-approval precondition

**Decision**: This feature depends on a `StandingApprovalPort` (name TBD by #211's own plan) with a single read method the escalation sweep calls before drafting a page: "does organization X currently have a valid standing approval for its escalation policy, and if so, what version?" If story #211 has not landed by the time this feature's tasks are implemented, the corresponding tasks are marked `[BLOCKED: #211]` in `tasks.md`, exactly as story #208 marked its tasks against #206/#207.

**Rationale**: This feature's spec (FR-007) is explicit that the approval *primitive* is out of scope here — #211 owns creating/auditing/revoking/version-binding it. Depending on a narrow read port keeps this feature's own code decoupled from #211's internal storage choice.

**Alternatives considered**: Building a placeholder/stub approval check inside this feature (e.g., an env flag) and later swapping it for #211's real port — rejected: it would risk shipping escalation that sends pages under a fake "always approved" stub if #211 slips, which is precisely the Principle V failure this feature must not risk. Blocking the send-path tasks cleanly on #211 is safer than a stub with a foot-gun default.

## R6 — Reading story #212's PagerDuty escalation-policy adapter

**Decision**: Chain resolution (`libs/oncall/src/escalation.ts`) takes an already-resolved `EscalationPolicyLevels | null` (from #212's adapter) plus the org's fallback list as **plain input data** — it does not call PagerDuty itself. If #212 has not landed, the PD-policy branch of chain resolution (User Story 2, Scenario 1) is implemented and unit-tested against a fixture shape matching #212's documented contract, and the wiring task that calls the real adapter is marked `[BLOCKED: #212]`.

**Rationale**: Mirrors R5's reasoning and the same pattern already used across this epic (#208 sequenced against #206/#207). The org-fallback-list path (User Story 2, Scenario 2) has zero dependency on #212 and can ship and be demonstrated independently, matching the spec's own Assumptions section.

**Alternatives considered**: Waiting for #212 to land before starting any of this feature's implementation — rejected as unnecessarily serial; the fallback-list path and the entire sweep/exhaustion/idempotency core (User Stories 1, 3, 4) have no dependency on #212 at all.
