# Phase 0 Research: Escalation Timer

**Revision note (2026-08-19, consolidation pass)**: this document was originally written for story
#210 alone, before story #211 (standing pre-approval) had any spec of its own, and before this
feature's implementation had actually started. Since then: (a) a parallel spec
(`specs/20260819-121251-oncall-escalation-loop/`) was independently drafted, researched (dispatched
to a stronger model against live source), and senior-reviewed; (b) per operator direction, its
findings are folded into this document instead of being kept as a competing spec. R1/R4 held up
unchanged on independent re-verification. R2/R3/R5/R6 are revised in place below (the original
reasoning is kept, struck through in spirit rather than deleted, with what's actually true today
substituted). R7-R13 are new decisions this pass added, covering: the standing-approval mechanism
itself (R7), a real defect found in the shipped `escalationPagedEvent` (R8), a missing
draft→approve→send step without which no escalation page would ever actually be delivered (R9), a
correction to this document's own audit-trail claim (R10), missing public API surface the sweep
needs (R11), the Principle V justification re-grounded in this repo's own code (not just the
constitution's text) (R12), and a frontend rendering gap for the new event types (R13).

## R1 — Sweep mechanism and interval

**Decision**: A `@nestjs/schedule` `@Cron` job (`EscalationSweepService`), same primitive as feature 040's `SelfMonReconcileService` and feature 025's `provisional-sweep.service.ts`, ticking every **60 seconds**.

**Rationale**: `@nestjs/schedule` is already an adopted dependency (Principle I — no new package). A 60s interval keeps SC-001's "escalates within one sweep interval of the timeout elapsing" tight relative to the default 5-minute timeout (worst case: escalation is ~1 minute late, i.e. ~20% of the default window) while remaining cheap: each tick does one RLS-safe tenant-enumeration query (R2) plus, only for tenants with something outstanding, a bounded per-incident timeline read. This mirrors feature 040's reconcile interval order-of-magnitude (15 min there, but that sweep is a retrospective *gap-detection* safety net over a slow-moving CloudWatch history API; this sweep is the *primary* mechanism driving a fast, minutes-scale user-facing loop, so a much tighter interval is required and justified).

**Alternatives considered**:
- *Per-incident in-process timer (`setTimeout`)* — rejected outright: does not survive a restart, and is actively wrong under Landfall's multi-replica requirement (Principle III) — the replica that received the original page might not be the one running when the timer would fire, and two replicas each running their own timer would double-escalate.
- *A distributed job scheduler / delayed-queue product (e.g., a Redis-backed delay queue)* — rejected as unjustified new infrastructure for this feature: the existing reconcile-sweep pattern already solves "idempotent periodic tenant-scoped work safe across replicas" for three prior features (040, 025, 030); introducing a second general mechanism duplicates capability Principle I already asks to avoid re-evaluating without cause.
- *Longer interval (5 min, matching the default timeout)* — rejected: it would make the *worst-case* escalation delay equal to the entire default timeout, so SC-001's "within one sweep interval" bound would be meaningless for orgs that configure a shorter timeout (the story's edge cases explicitly cover an admin lowering the timeout mid-incident).

**Addendum (2026-08-19, confirmed on re-verification)**: `CronExpression.EVERY_MINUTE` from
`@nestjs/schedule` is the exact constant (no custom cron string needed) — 7 live `@Cron` call sites
confirmed in `apps/core-api/src/{slo,selfmon,edge,voice,mcp-gateway,tenant-idp}/*.ts`, and
`ScheduleModule.forRoot()` is already imported from 5 separate modules, documented at
`cli-handoff-sweep.service.ts:11-20` as "the standard, documented-safe NestJS pattern for a
`@Global()` dynamic module" — so `OnCallModule` adding it is precedent-following, not a new global.
**One addition this pass makes to R1's original design**: an overlap-safety tick lock, copied from
`apps/core-api/src/slo/slo-burn-rate.cache.ts`'s `acquireTick()`/`releaseTick()` (Redis
compare-and-delete, `TICK_LOCK_TTL_MS` kept **shorter** than the 60s cron interval so a holder that
dies without releasing can never block a whole extra tick). This is a cost optimization, not the
correctness guarantee — correctness comes from the idempotency key (R4) and the timeline-derived
fold, exactly as `selfmon-reconcile.service.ts`'s own header comment already argues ("with N
replicas, N sweeps run … a duplicate sweep is harmless — it just recomputes the same answer").
Redis is already a hard dependency (`RedisIoAdapter` in `main.ts`), so this adds no new
infrastructure (Principle I).

## R2 — RLS-safe cross-tenant enumeration for the sweep; config storage: `organizations` columns, not a dedicated table

**Decision (enumeration — unchanged)**: A new `SECURITY DEFINER` Postgres function,
`landfall_list_open_incident_tenant_ids()` (renamed from the original
`landfall_list_oncall_escalation_tenant_ids()` — same shape, more accurate name since it narrows by
open-incident presence, not by a per-incident outstanding-page check that would need a row read to
answer), mirroring migration `0012`'s `landfall_list_slo_tenant_ids`. It runs as the migration owner
(bypassing `FORCE ROW LEVEL SECURITY`) but returns only tenant ids, never row data. The sweep then
re-enters ordinary `withTenant`-scoped RLS per tenant id to do the real timeline read and any write.
`Incident.status` (the column this function filters on) is an explicitly-labelled read-model
projection column (`schema.prisma:664-665`) — correct for narrowing *which tenants to look at*, but
the sweep's actual "is this incident open" check per-incident MUST use `OnCallService.isOpen()`
(folds the timeline, fails closed), not this column, for FR-012.

**Decision (config storage — REVISED 2026-08-19, supersedes the original)**: Store the per-org
escalation timeout + fallback responder list as two nullable columns on `organizations`
(`escalation_timeout_minutes INTEGER`, `escalation_fallback_responders JSONB`), **not** a dedicated
`OnCallEscalationConfig` table as originally proposed in data-model.md. Create exactly one new
dedicated table — for the standing approval (R7) — since that entity genuinely needs row-level
history a column cannot express.

**Why this reverses the original decision**: the original rationale ("consistent with the repo's
existing precedent of small dedicated per-capability config models") predates two migrations that
landed after this research was first written and both chose columns instead:
`0033_oncall_handoff_warning_minutes` (this exact feature's own sibling, story #213's
`on_call_handoff_warning_minutes` column, NULL meaning "use platform default" — the identical shape
this feature's `timeoutMinutes` needs) and `0043_workflow_config` (`workflow_config JSONB` column
for structured, ordered configuration — the identical shape this feature's `fallbackResponders`
needs). The schema comment on 0033's Prisma field states the applicable rule directly: "Tenant
CONFIGURATION, not incident-timeline truth, so a plain mutable column on `organizations` (same
precedent as `guestJoinEnabled`/`edgeAutoAttachEnabled`) rather than an event or a table of its
own." No RLS policy change is needed either way — `organizations` is already the tenant row.

**Alternatives considered**:
- *Grant the sweep's DB role bypass-RLS / superuser access* — rejected: exactly the anti-pattern Principle II is designed to prevent; a bug in the sweep's own query would then have unrestricted cross-tenant read/write reach instead of being scoped one tenant at a time by `withTenant`.
- *Enumerate ALL tenants every tick and let RLS silently filter* — rejected: this is the failure mode the `0012` postmortem already identified — under `FORCE RLS` with the `landfall_app` role and no tenant context set, a naive cross-tenant read returns **zero** rows, not all rows, so "enumerate everyone" would silently sweep nobody.
- *Dedicated `OnCallEscalationConfig` table (original decision)* — superseded per above; keeping it would have meant a third precedent for a per-org-config shape this codebase has since standardized onto columns twice in a row.

## R3 — Where the "outstanding page" and "exhausted round" derivation lives

**Decision (REVISED 2026-08-19)**: Only ONE new pure function is needed:
`isOutstandingPastTimeout(join: JoinStatus, pagedAt: string, timeoutMinutes: number, now: Date): boolean`,
in a new small module `libs/oncall/src/escalation-outstanding.ts`. `isExhausted()` as originally
proposed is **not needed as a separate function** — it was written before `libs/oncall/src/escalation.ts`
shipped, and that file's `resolveNextEscalation()` already returns `outcome: 'chain-exhausted'`
directly as one of its three outcomes (the other two being `'next-level'` and `'no-chain'`). Calling
a second, separately-named predicate to ask a question the already-shipped function already answers
would be redundant, not an improvement. `outstandingPages()` (plural, timeline-snapshot-wide) as
originally proposed is also not needed as its own function — the sweep composes
`isOutstandingPastTimeout()` per-responder against the already-assembled `JoinState[]` (from
`joinStates()`, shipped) inline, since that assembly already exists as a reusable unit
(`OnCallService`'s join-state read, R11) and a second wrapper around it would only rename the same
loop.

**Rationale**: Keeps the correctness-critical logic (what counts as "past timeout") exhaustively
unit-testable via fixtures with no Testcontainers, matching `libs/oncall/test/join-state.spec.ts`/
`paging.spec.ts`'s existing convention. `now` is passed in explicitly (never read from `Date.now()`
inside the pure function) so tests can exercise exact-boundary and just-past-boundary timing
deterministically. This is a *narrower* surface than originally planned, not a smaller effort
overall — the effort moves to R7 (the standing approval, previously out of scope for this
document) and R9 (making the send path actually work).

**Alternatives considered**: Computing timeout/exhaustion inline inside `EscalationSweepService` (the NestJS service) was rejected — it would force every edge case in the spec (race with a late ack, mid-incident timeout reconfiguration, overlapping ticks) to be tested only through the slower Testcontainers integration suite, and would mix I/O with the actual decision logic the spec's acceptance scenarios are about. Re-implementing `isExhausted()`/`outstandingPages()` as originally named — rejected per above, since it would duplicate `resolveNextEscalation()`'s already-shipped, already-tested `chain-exhausted` outcome under a second name.

## R4 — Escalation-level idempotency key

**Decision**: Extend `libs/oncall/src/paging.ts` with `escalationIdempotencyKey(incidentId, responderId, resolutionSeq, level)`, which is `${pagingIdempotencyKey(incidentId, responderId, resolutionSeq)}:L${level}`.

**Rationale**: Reuses the existing, already-tested `pagingIdempotencyKey` rather than inventing a parallel scheme (per repo convention of extending existing primitives — see CLAUDE.md's 048/055 entries doing exactly this for their own event/idempotency extensions). Appending the level as a suffix keeps one escalation page per (incident, responder, round, level) unique even if the *same* responder is (unusually) present at two different fallback-list levels, and keeps the key format grep-discoverable as a paging-key superset.

**Alternatives considered**: A level-only key (`incidentId:resolutionSeq:level`, dropping responderId) was rejected — it would collapse two different responders escalated-to at the same level of two different rounds into a false collision if `resolutionSeq` were ever reused (it is not, per feature 028, but keeping responderId in the key costs nothing and removes the dependency on that invariant holding forever).

**Addendum (2026-08-19, confirmed already shipped)**: `escalationIdempotencyKey` and its base
`pagingIdempotencyKey` both exist exactly as designed here, in `libs/oncall/src/paging.ts:20-22,43-50`,
byte-asserted at `libs/oncall/test/paging.spec.ts:145-148` (e.g. `inc123:PUSER1:12:L2`). **No new work
needed on the key itself.** The open work is the *call-site* dedupe loop — copy
`OnCallService.pageResponders()`'s existing timeline-scan-for-existing-keys pattern
(`oncall.service.ts:353-357,369-370`) rather than re-deriving it.

## R5 — Standing approval: no longer a read-only precondition on an external port — implemented directly (REVISED 2026-08-19)

**Original decision (superseded)**: depend on a `StandingApprovalPort` implemented by sibling story
#211, block the send-path tasks on it landing.

**What actually happened**: story #211 was never separately spec'd anywhere in this repo — there is
no other document for it to live in. Blocking indefinitely on a spec that doesn't exist is not a
safe default, it is an indefinite block. This feature's User Story 4 (spec.md, revised 2026-08-19)
now implements the standing approval directly: a new tenant-scoped, `FORCE ROW LEVEL SECURITY`,
append-only table (`oncall_escalation_approvals`, one row per grant/revoke — data-model.md), a
content-hash version-binding mechanism mirroring feature 009's message-approval versioning (R7), and
admin-only grant/revoke/status endpoints mirroring `oncall-egress.controller.ts`'s guard stack.

**What is preserved from the original decision**: the *shape* of the read the sweep needs —
"does organization X currently have a valid standing approval, and if so, what version?" — is
unchanged, and is still exposed as a narrow internal read (`EscalationApprovalService.getStatus(tenantId)`)
so the sweep's own code does not need to know the approval's storage details. The original
rationale for a fail-closed-by-default posture is *strengthened*, not dropped: because this feature
now owns both sides, the default state before any admin ever grants an approval is still "no valid
approval → refuse and record why", verified directly rather than relying on a separate stub module's
default.

**Alternatives considered**: Building a placeholder/stub approval check (e.g., an env flag) and
leaving the real mechanism for an indefinite future PR — rejected for the same reason the original
research rejected it: an "always approved" stub, or worse, a "some day, still not built" state, is
precisely the Principle V failure this feature must not risk. Implementing the real mechanism now,
scoped tightly (R7), is safer than either a stub or an open-ended block.

## R6 — Reading story #212's PagerDuty escalation-policy adapter (contract corrected 2026-08-19)

**Decision**: Chain resolution (`libs/oncall/src/escalation.ts`'s `buildEscalationChain`) takes an
already-resolved `EscalationLevel[]` (from #212's adapter, via its `policyLevels` parameter) plus the
org's fallback list as **plain input data** — it does not call PagerDuty itself. If #212 has not
landed, the PD-policy branch of chain resolution (User Story 2, Scenario 1) is implemented and
unit-tested against a fixture shape matching #212's documented contract, and the wiring task that
calls the real adapter is deferred until it lands.

**Contract correction (2026-08-19)**: the original text here invented a
`resolvePolicy(tenantId, serviceRef) => {outcome: 'resolved'|'not-configured'|'lookup-failed', ...}`
port shape "so #212's plan and this plan agree on the boundary." Story #212 in fact already has its
own full spec at `specs/058-pd-schedules-escalation/`, with a real, already-designed contract at
`contracts/pagerduty-adapter-reads.md` that does **not** match the invented shape:

```ts
async readEscalationPolicy(
  config: IntegrationConfigValues,
  q: EscalationPolicyQuery,     // { policyId: string }
  ctx: VerifyContext,
): Promise<EscalationPolicyReadResult>   // { policyRef: string; levels: EscalationLevel[] }
```

It **throws** on a genuine transport/HTTP failure (no `lookup-failed` outcome variant — the caller
catches), and returns `{ policyRef, levels: [] }` (never throws) for a policy that resolves to zero
usable responders. `EscalationLevel[]` is exactly what `buildEscalationChain({ policyLevels })`
already accepts, so wiring #212 in later is a one-line change at the sweep's call site with no
change to `libs/oncall`. This feature's sweep must catch #212's thrown errors itself and record the
honest "lookup failed" outcome at its own boundary (FR-014) — `EscalationOutcome`
(`libs/oncall/src/types.ts:197`) has no `'lookup-failed'` variant of its own, so this distinction is
made by the sweep/timeline-event layer, not inside the pure chain-resolution types.

**Rationale**: Mirrors the original reasoning and the same pattern already used across this epic
(#208 sequenced against #206/#207). The org-fallback-list path (User Story 2, Scenario 2) has zero
dependency on #212 and can ship and be demonstrated independently, matching the spec's own
Assumptions section.

**Alternatives considered**: Waiting for #212 to land before starting any of this feature's
implementation — rejected as unnecessarily serial; the fallback-list path and the entire
sweep/exhaustion/idempotency/approval core (User Stories 1, 3, 4) have no dependency on #212 at all.
Keeping the originally-invented port shape as "guidance" even though it doesn't match #212's real
contract — rejected: it would actively mislead whoever wires the PD branch in later.

## R7 — Standing approval versioning: mirror feature 009's `versionOf`/`canSend` exactly (new, 2026-08-19)

**Decision**: Define `escalationPolicyVersionOf(config: EscalationConfig): string` as a DJB2 content
hash over the org's own stored escalation configuration (timeout + ordered fallback responder ids),
byte-for-byte the same hash shape feature 009 already uses:

```ts
// libs/comms/src/messages.ts:9-14 (existing, verified) — the model this mirrors
export function versionOf(channel: string, body: string): string {
  const canonical = `${channel} ${body}`;
  let h = 5381;
  for (let i = 0; i < canonical.length; i++) h = ((h << 5) + h + canonical.charCodeAt(i)) >>> 0;
  return `v${h.toString(16)}`;
}
```

The approval row stores the version it was granted for. Validity is a pure comparison:
`approval.policyVersion === escalationPolicyVersionOf(currentConfig)` AND the latest row for that
tenant is a `'granted'` action, not `'revoked'`. `canSend`'s own three-way named-reason refusal
(`libs/comms/src/messages.ts:74-83`: `'not-approved' | 'approver-not-human' | 'version-mismatch'`)
is the model for this feature's own three named refusal reasons: `'no-approval'`,
`'approval-revoked'`, `'approval-version-mismatch'`.

**Rationale**: No monotonic counter is stored anywhere — the version IS the content, so an edit is
structurally impossible to miss (there is no separate "did anyone remember to bump the version"
step). This directly satisfies FR-016 and the edge case "an admin approves, a *different* admin
later edits it, the approval still invalidates" (the editor's identity is irrelevant because only
content feeds the hash). PagerDuty-side policy content is deliberately excluded from the hash
(FR-016, 2026-08-19 spec clarification) since Landfall does not store or own it.

**Residual risk, named rather than hidden**: if a PD policy later drives chain resolution (once
#212 lands), PD-side edits to that policy stay outside this hash forever, unwatched — free today
(no PD-policy read exists yet, so nothing can drift), but not free once #212 lands. Mitigation for a
future pass: bind the approval to the PD policy *reference* (its id), not its content, so a policy
swap (a different `policyRef` entirely) is still detectable even though in-place edits to an
unchanged policy id are not. Recorded here as a known, accepted gap for this feature's scope, not
silently ignored.

**Alternatives considered**: A monotonic version counter bumped on every edit — rejected: requires
every write path to remember to bump it, which is exactly the kind of "forgettable step" Principle
IV's event-sourced-truth posture exists to avoid; a content hash cannot be forgotten because it is
computed, not maintained.

## R8 — REAL DEFECT: `escalationPagedEvent` omits `resolutionSeq`, breaking round-scoping (new, 2026-08-19)

**Decision**: Fix `escalationPagedEvent` to accept and record `resolutionSeq` as its first parameter
(matching its sibling `escalationExhaustedEvent`, which already does), and extend
`attemptedEscalationLevels(events, resolutionSeq?)` with an optional round filter. Both changes are
additive/backward-compatible — nothing outside unit tests calls either function today (R0), so there
is no existing caller to break.

**Evidence**: `libs/oncall/src/events.ts:89-100`, `escalationPagedEvent` writes
`payload: { level, responderIds, chainSource, policyRef, at }` — no `resolutionSeq`. Its sibling
`escalationExhaustedEvent` (`:141-158`) DOES take `resolutionSeq` as its first parameter. Independently
re-derived, not merely re-cited: `libs/oncall/src/escalation.ts:90-100`'s `attemptedEscalationLevels`
filters on `e.type !== ONCALL_EVENT_TYPES.escalationPaged` only and reads `payload.level` with no
round awareness at all.

**Consequence if left unfixed**: `buildEscalationChain` renumbers every chain `1..N`
(`escalation.ts:65,74`), so when an incident re-pages (a new `oncall.resolved` mints a new
`lookupSeq` — `oncall.service.ts:117-121`), the fold still sees levels 1..N as "attempted" from the
PREVIOUS round. `resolveNextEscalation`'s `chain.levels.find(l => !attemptedSet.has(l.level))`
(`escalation.ts:139`) then finds nothing, and returns `outcome: 'chain-exhausted'` immediately for
the new round — the new round never escalates at all. This breaks FR-008a (new), FR-011, SC-002, and
SC-003, and directly contradicts this spec's own round-scoping edge case (page acknowledgement,
feature 055, is round-scoped; escalation, as shipped, was not).

**Qualification**: this defect is **latent, not currently misbehaving** — every escalation primitive
is dead-wired (R0: zero references outside unit tests), so nothing in production has hit it yet.
It must still be fixed as part of this feature's Foundational work, before the sweep starts calling
these functions for real, not filed as a separate pre-existing-bug ticket.

## R9 — REAL GAP: chain resolution alone would never actually send anything (new, 2026-08-19)

**Decision**: The sweep's send path MUST call the full `CommsService` sequence —
`draft()` → `approve()` → `send()` — not `draft()` alone. The automated `approve()` call must be
attributed to the human admin who granted the standing approval (R7), producing a real
`actorType: 'human'` approval event (`IncidentsService.appendEvent`, verified at
`incidents.service.ts:268` — `actorType` defaults to `'human'` unless the caller explicitly marks it
`'system'`), so `canSend`'s `approvedByHuman` check (`libs/comms/src/messages.ts:44-51`, derived from
`e.actorType !== 'system'`) is genuinely satisfied rather than bypassed. The escalation page's own
draft MUST pass `escalationIdempotencyKey(...)` as its explicit `idempotencyKey` (overriding
whatever key `buildPagingNotification` would default to) — passing the built default through, the
way `pageResponders()` does for an *initial* page at `oncall.service.ts:382`, would collide a
level-1 escalation page with the original page to the same responder in the same round and get
silently suppressed as a duplicate.

**Evidence for the gap**: `CommsService.draft()` only appends `comms.message.drafted` — it does not
send anything. `canSend` (`libs/comms/src/messages.ts:74-83`) refuses to send an unapproved message
(`reason: 'not-approved'`) or one approved by a non-human actor (`reason: 'approver-not-human'`).
Without an explicit approve+send step, every escalation page the sweep drafted would sit forever as
an unsent draft — User Story 2's Acceptance Scenario 1, SC-001, and the epic's own "Done when: an
unacknowledged page escalates … without a human babysitting the timer" would all fail silently (no
error, just nothing ever arriving).

**Rationale**: this is not a new send *path* — it is the same `draft → approve → send` sequence
every other message in this codebase already goes through (feature 009's whole point). The standing
approval (R7/User Story 4) is precisely what authorizes calling `approve()` on the automation's own
behalf instead of requiring a live human click per page, which is the guardrailed exception this
feature's Principle V treatment (R12) is built around.

## R10 — Correction: the audit interceptor does NOT capture old/new values

**Decision**: FR-019 (this document's approval endpoints) must not claim the audit trail records
"old value, new value" — it doesn't. `libs/observability/src/audit/audit.interceptor.ts:209-226`
persists `{tenantId, actorType:'human', actorId, action:<HTTP method>, targetType:null,
targetId:<url>, outcome, metadata:{emittedAt, apiKeyId?}}` — the request body is never read. The
version an approval covers, and the resolved display name of who granted/revoked it, must be columns
on the approval row itself (R7), which FR-015/FR-017/FR-020 require anyway. The interceptor supplies
the tamper-evident "someone POSTed to this URL at this time" chain; the row supplies the semantics.
This corrects this document's original R2 paragraph's implicit assumption (never stated as fact, but
worth being explicit about now that the approval endpoints exist) and this feature's now-superseded
`contracts/escalation-timer.md` claim of "audited (actor, old value, new value)."

## R11 — Public API surface the sweep needs but `OnCallService` doesn't currently expose (new, 2026-08-19)

**Decision**: `EscalationSweepService` needs read access to `OnCallService`'s timeline fetch, its
`isOpen()` open/closed check, and its join-state assembly (`presenceFromTimeline` + `joinStates` +
round-scoped ack filter) — all of which exist today but are `private` methods on `OnCallService`
(`oncall.service.ts`) or return a narrower shape (`getJoinStates()` returns `{ items: JoinState[] }`,
not the raw pieces the sweep needs to also read `pagedAt` timestamps per responder). Rather than
duplicate this logic in a second service, widen `OnCallService`'s surface: promote `timeline()` and
`isOpen()` to `public` (or add thin public wrappers), and add one new method,
`assembleJoinState(slug, incidentId): Promise<{ resolution, presence, acked, joinStates, timeline }>`,
that returns the full assembly the sweep needs (superset of what `getJoinStates()` already returns).

**Rationale**: `getJoinStates()`'s existing assembly (`oncall.service.ts:197-207`) is the exact
correct logic — reusing it is the point of R3/R5 of the original research. The gap is purely
accessibility (`private` → `public`) and shape (the sweep needs the constituent parts, not just the
final `JoinState[]`, since it also needs each responder's page-draft timestamp to compute
`isOutstandingPastTimeout`). This is a minimal, additive widening, not a redesign.

## R12 — Principle V: grounding the justification in this repo's own code, not just the constitution's text (new, 2026-08-19)

**Decision**: The Constitution Check's Principle V treatment must state precisely what is relaxed —
and must not claim that sending a page falls outside Principle V's scope entirely, because this
repo's own code already disagrees with that framing. `libs/comms/src/messages.ts:74` labels
`canSend` **verbatim** "THE egress gate (Constitution V)", and `apps/core-api/src/oncall/oncall.controller.ts`'s
header states paging deliberately rides that same gate "so the egress gate is not duplicated" —
i.e., this codebase already treats message *sending* as squarely Principle V's territory, paging
included. The correct framing is narrower and more honest: what this feature relaxes is not
"whether Principle V applies," but **who performs the approval click** — from a human clicking
"approve" on this one specific message, to a human having already granted a standing, revocable,
content-bound approval for the *class* of message ("an escalation page drafted by this exact,
approved chain, for this org"), consumed automatically thereafter. The scope of what is authorized
this way is deliberately the narrowest possible: `kind: 'page'` messages, drafted by the sweep,
against the approved configuration — nothing else in the system gains an unattended-send path.

**The (now six) guardrails, each traceable to an FR**:
1. Real, explicit, per-org human decision (FR-015) — not an implicit default.
2. Content-bound (FR-016, mechanism R7) — any edit to the org's own config invalidates it automatically.
3. Revocable at any time, effective the very next sweep tick, mid-chain included (FR-017 + spec edge case).
4. Scoped to the narrowest class of action: a `kind: 'page'` notification, drafted by this feature's own sweep against the exact approved configuration — not a general unattended-send grant.
5. **(added 2026-08-19)** Attributable to a named, resolvable human — the automated `approve()` call (R9) must be attributed to the specific admin who granted the standing approval; if that admin's identity cannot be resolved, the send refuses rather than proceeding with an unattributed approval.
6. Fully audited: grant/revoke via the global `AuditInterceptor` (R10); every escalation, refusal, and exhaustion as an immutable timeline event (FR-009/FR-011/FR-007).

Absent a valid approval, the sweep fails closed — refuses to send, records a named reason — never
fails open, which is the same posture `canSend`'s own named-reason refusal already models.

## R13 — Frontend rendering gap for the new event types (new, 2026-08-19)

**Decision**: The room's timeline/feed renderer must be extended to handle
`oncall.escalation.paged`, `oncall.escalation.exhausted`, and `oncall.escalation.refused` with a
human-readable summary line each (FR-011b).

**Evidence**: the existing `messageRenderers`-shaped component that maps timeline event types to a
rendered summary returns `null`/falls through to a generic unrendered case for every `oncall.*` type
today — there is no existing renderer entry for any of them, escalation included. Without this,
User Story 3's "loud, never silent" would be true of the raw timeline data but not of what a human
actually sees when reading the room, which defeats the story's own purpose.

**Rationale**: This is the smallest possible frontend footprint that satisfies "loud" — three new
render-case entries, no new page, no new component tree, consistent with plan.md's Technical
Context note that this feature's UI footprint was intended to be "the timeline events it appends,
which existing timeline rendering already displays generically" — that assumption was not quite
true and is corrected here rather than left as a silent gap.
