# Feature Specification: PD adapter — read schedules + escalation policies

**Feature Branch**: `058-pd-schedules-escalation`
**Created**: 2026-08-08
**Status**: Draft
**Input**: User description: "PD adapter: read schedules + escalation policies" (GitHub issue landfalls-ai/landfall#212, part of Epic #193 "P0-3 · On-call context in the room — schedules & handoff awareness")

## User Scenarios & Testing *(mandatory)*

<!--
  This feature has no end-user-facing surface of its own. It extends a read-only
  integration adapter (`libs/integrations/src/pagerduty-adapter.ts`) with two new
  operations that two OTHER, separately-planned stories consume as inputs:
  #213 (room surface: on-call now/next/handoff warning) and #210 (escalation
  timer). The "users" below are those downstream consumers plus, transitively,
  the incident responder who benefits once #213/#210 ship. Each user story is
  independently testable against the adapter's own contract (recorded PagerDuty
  API fixtures), with no dependency on #213 or #210 existing yet.
-->

### User Story 1 - Resolve current + next on-call per schedule with shift boundaries (Priority: P1)

As the on-call room-surface feature (#213), I need to ask the PagerDuty adapter,
for a given schedule (or set of schedules) and a handoff-horizon time window,
who is on call right now, who is on call next, and exactly when the current
shift ends / the next one starts — so the room can show "primary hands off in
40 minutes" without the caller having to know anything about PagerDuty's own
`GET /schedules` response shape.

**Why this priority**: This is the harder and more valuable of the two new
reads — schedule/shift data is what makes a *handoff-during-incident* warning
possible at all, which is the epic's headline scenario ("primary hands off in
40 minutes"). Without it, #213 cannot ship its core acceptance criterion.

**Independent Test**: Call the adapter's new schedule-read operation against a
recorded fixture PagerDuty `GET /schedules` response (via the injected fake
client) covering a schedule with a currently-active shift and a next shift
starting later, and assert the returned current/next on-call entries and their
shift start/end timestamps match the fixture — no real network call, no
dependency on #213's UI or #210's timer existing.

**Acceptance Scenarios**:

1. **Given** a configured PagerDuty credential and a schedule id with an
   active shift and a scheduled next shift, **When** the adapter resolves the
   schedule for a time window covering both, **Then** it returns the current
   on-call responder(s) with the active shift's start/end timestamps and the
   next on-call responder(s) with the next shift's start/end timestamps.
2. **Given** a schedule id with no on-call coverage for part of the requested
   window (a gap), **When** the adapter resolves the schedule, **Then** it
   returns an honest "no coverage" outcome for that portion rather than
   fabricating a responder.
3. **Given** no PagerDuty credential configured for the tenant, **When** the
   schedule-read operation is called, **Then** it fails closed (throws / an
   honest failure) exactly like the existing `readOnCall` operation does today
   — never a fabricated result.
4. **Given** multiple schedule ids requested together, **When** the adapter
   resolves them, **Then** each schedule's current/next/shift-boundary result
   is returned distinctly, keyed by schedule id.

---

### User Story 2 - Resolve escalation policy levels to named responders (Priority: P1)

As the escalation-timer feature (#210), I need to ask the PagerDuty adapter
for a given escalation policy id and get back its levels **already resolved to
named responders** (id, display name, email, role) in ascending level order —
not raw PagerDuty policy/user references — so that `buildEscalationChain()` in
`libs/oncall/src/escalation.ts` can consume the result directly as
`policyLevels` with no further lookups.

**Why this priority**: Equal priority to Story 1 — the story's acceptance
criteria name both reads as required, and #210's escalation-chain fallback
logic already has a defined input contract (`EscalationLevel[]` of resolved
`OnCallResponder[]`) waiting for this data. Shipping only one of the two reads
leaves the epic half-done.

**Independent Test**: Call the adapter's new escalation-policy-read operation
against a recorded fixture PagerDuty `GET /escalation_policies` response (via
the injected fake client) with two or more escalation rules, and assert the
returned levels are ordered ascending, each responder is resolved to a name
(not a bare PagerDuty user reference), and the shape matches
`EscalationLevel`/`OnCallResponder` in `libs/oncall/src/types.ts` closely
enough that `buildEscalationChain()` accepts it unmodified.

**Acceptance Scenarios**:

1. **Given** a configured PagerDuty credential and an escalation policy id
   with multiple ordered rules, each targeting one or more users, **When** the
   adapter resolves the policy, **Then** it returns an ordered list of levels,
   each carrying the resolved named responder(s) for that level (never a bare
   PagerDuty user id).
2. **Given** an escalation policy whose target is a schedule rather than a
   named user for one of its levels, **When** the adapter resolves the policy,
   **Then** that level's responder(s) are resolved to the person(s) currently
   on-call for that schedule (consistent with how PagerDuty itself pages), not
   left as an unresolved schedule reference.
3. **Given** no PagerDuty credential configured for the tenant, **When** the
   escalation-policy-read operation is called, **Then** it fails closed,
   consistent with Story 1 and the existing `readOnCall` operation.
4. **Given** an escalation policy id that PagerDuty reports has no rules (or
   only rules with no resolvable responder), **When** the adapter resolves the
   policy, **Then** it returns an empty/honest result (an empty levels list)
   rather than throwing or fabricating a level — the caller (#210's
   `buildEscalationChain`) already treats an empty/absent policy as "fall back
   to the org responder list," so this must not be indistinguishable from a
   transport error.

### Edge Cases

- What happens when a shift is active right now with no scheduled "next" shift
  within the requested `since`/`until` window (e.g., an open-ended override)?
  The adapter reports current on-call plus an honest "no next shift found in
  window" rather than omitting the field or guessing.
- What happens when the requested `since`/`until` window is in the past or
  wholly before any shift starts? The adapter returns whatever PagerDuty
  reports for that window (which may be no coverage) — it does not silently
  substitute "now."
- What happens when PagerDuty returns more than one on-call entry for the same
  schedule at the same moment (e.g., an override stacked on the base
  schedule)? The adapter surfaces all of them rather than picking one
  arbitrarily, mirroring how `readOnCall` already de-dupes/labels multiple
  simultaneous responders today.
- What happens when an escalation policy level has a repeat/loop-back rule (a
  policy that cycles back to level 1 after exhausting all levels)? Resolving
  policy levels is a read-only description of the policy's *rungs*, not a
  simulation of paging through them — the adapter returns the levels as
  PagerDuty defines them; whether/how a caller loops is #210's concern, not
  this adapter's.
- What happens when PagerDuty's API returns an HTTP error (rate limit,
  auth failure, 5xx) partway through resolving one of several requested
  schedules or one escalation policy? The whole operation fails (throws) so
  the caller records one honest failure — no partial, silently-incomplete
  result is returned as if it were complete.
- What happens when a schedule or escalation policy id does not exist / was
  deleted in PagerDuty? The adapter surfaces PagerDuty's own "not found"
  response as an honest failure/empty outcome, not a fabricated empty
  schedule.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The adapter MUST add a read-only operation that, given one or
  more PagerDuty schedule ids and a `since`/`until` time window, returns the
  current on-call responder(s) and the next on-call responder(s) for each
  schedule, together with the shift start/end timestamps that bound each.
- **FR-002**: The adapter MUST add a read-only operation that, given a
  PagerDuty escalation policy id, returns the policy's levels in ascending
  order, each level's responders resolved to named individuals (id, display
  name, email where available, role) rather than raw PagerDuty references.
- **FR-003**: Both new operations MUST use the same fail-closed credential
  resolution the adapter's existing `readOnCall`/`verify` operations use
  (the tenant's configured PagerDuty API token via the existing vault-backed
  config path) — an unconfigured credential MUST fail honestly, never return
  a fabricated or empty-but-successful result indistinguishable from "no
  on-call."
- **FR-004**: Both new operations MUST call PagerDuty exclusively through the
  adapter's existing constructor-injected client seam (the same
  `PdClientFactory`/`PdClientLike.get()` pattern `readOnCall` uses today), so
  every test injects a fake client and no operation ever makes a real
  `pagerduty.com` call in a test.
- **FR-005**: Neither new operation MUST perform any write/mutating call to
  PagerDuty (GET only) — consistent with the adapter's existing, unconditional
  read-only guarantee.
- **FR-006**: A transport or HTTP error from PagerDuty on either new operation
  MUST cause the operation to fail (throw) rather than return a partial or
  fabricated result, so the caller can record an honest failure — the same
  contract `readOnCall` already provides.
- **FR-007**: The escalation-policy-read operation's output shape MUST be
  compatible with (structurally satisfy, or trivially map onto)
  `libs/oncall/src/types.ts`'s `EscalationLevel`/`OnCallResponder` types, since
  it is what `buildEscalationChain()` in `libs/oncall/src/escalation.ts` will
  consume as `policyLevels`.
- **FR-008**: When an escalation policy level's target is a schedule (rather
  than a directly-named user), the adapter MUST resolve that level's
  responder(s) to the person(s) currently on-call for that schedule rather
  than leaving the level unresolved or empty.
- **FR-009**: An escalation policy with no rules, or whose rules resolve to no
  reachable responder, MUST return an empty levels list (an honest "no usable
  policy") rather than throwing — distinct from a transport/HTTP failure,
  since callers need to tell "PagerDuty said this policy is empty" apart from
  "PagerDuty could not be reached."
- **FR-010**: The schedule-read operation MUST accept multiple schedule ids in
  one call and return each schedule's result keyed distinctly (never merge
  results across schedules).
- **FR-011**: Both new operations MUST be covered by unit tests using
  recorded/fixture PagerDuty API response payloads, following the existing
  `libs/integrations/test/pagerduty-oncall.contract-spec.ts` contract-spec
  pattern (one fixture-driven spec file per operation, or an extension of the
  existing suite) — including at minimum: a successful multi-entry resolution,
  an empty/no-coverage result, an HTTP-error case, and a missing-credential
  case, per operation.
- **FR-012**: This feature MUST NOT add or change any web/API-surface route,
  UI component, or `OnCallService`/timer logic outside
  `libs/integrations/src/pagerduty-adapter.ts` (and its direct supporting
  types/tests) — surfacing these reads in the room is story #213's scope, and
  consuming them for escalation timing is story #210's scope, both planned
  separately.

### Key Entities *(include if feature involves data)*

- **Schedule on-call resolution**: Per requested schedule id, the current
  on-call responder(s) with their active shift's start/end, and the next
  on-call responder(s) with their upcoming shift's start/end, for the
  requested time window. Read-only projection of PagerDuty's `GET /schedules`
  (with `since`/`until`); not persisted anywhere by this feature.
- **Escalation policy chain (resolved)**: Per requested escalation policy id,
  an ordered list of levels, each carrying its resolved named responder(s).
  Read-only projection of PagerDuty's `GET /escalation_policies`; shaped to
  match (or trivially map to) `libs/oncall/src/types.ts`'s
  `EscalationChain`/`EscalationLevel`. Not persisted anywhere by this feature
  — the caller (#210) is what will fold it into event-sourced timeline state.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Given a recorded PagerDuty schedule fixture with an active and a
  next shift, the adapter's schedule-read operation returns the correct
  current and next on-call responder and both shifts' exact start/end times,
  verified in a fixture-driven unit test with no real network call.
- **SC-002**: Given a recorded PagerDuty escalation-policy fixture with
  multiple ordered levels, the adapter's escalation-policy-read operation
  returns every level in the correct order with every responder resolved to a
  name (zero raw/opaque PagerDuty references left in the result), verified in
  a fixture-driven unit test.
- **SC-003**: 100% of the new adapter code paths (both operations: success,
  empty/no-coverage, HTTP error, missing credential) are covered by unit
  tests using recorded fixtures — zero test in the new suite makes a real
  call to `pagerduty.com`.
- **SC-004**: The escalation-policy-read operation's output can be passed to
  `buildEscalationChain()` (`libs/oncall/src/escalation.ts`) as `policyLevels`
  without any adapter-side reshaping beyond what a thin call-site mapper would
  reasonably do — verified by a test that feeds a resolved fixture result
  through `buildEscalationChain()` and asserts a non-`none` chain source with
  levels.
- **SC-005**: Zero change in behavior to any existing PagerDuty adapter
  operation (`verify`, `readOnCall`) or existing consumer of the adapter — the
  existing `pagerduty-oncall.contract-spec.ts` suite and every other existing
  test in the repository continue to pass unmodified.

## Assumptions

- The two new reads are exposed as new methods on the existing
  `PagerDutyIntegrationAdapter` class (mirroring `readOnCall`'s shape:
  `(config, query, ctx) => Promise<Result>`), not as a new adapter or a new
  capability id — `oncall-read` already covers "read on-call reality from
  PagerDuty" as a capability, and Epic #193's own framing groups schedules +
  escalation policies under that same read-only surface.
- Resolving a schedule-target escalation level to "whoever is currently
  on-call for that schedule" (FR-008) reuses the same current-on-call
  resolution logic as the schedule-read operation (Story 1) internally, so
  there is exactly one place in the adapter that answers "who is on-call for
  schedule X right now."
- The `since`/`until` window for the schedule-read operation is supplied by
  the caller (a concrete pair of timestamps) rather than the adapter inventing
  a default horizon — #213 (or whoever calls this) decides how far ahead to
  look for a handoff warning; this feature only makes the read possible.
- Consistent with the existing `readOnCall` operation, both new operations use
  PagerDuty API v2 (`https://api.pagerduty.com`) via the same official
  `@pagerduty/pdjs` client already a dependency of this adapter — no new
  third-party PagerDuty SDK or npm dependency is introduced.
- Rate limiting / pagination of PagerDuty's list endpoints (`GET /schedules`,
  `GET /escalation_policies` can both be paginated by PagerDuty for tenants
  with many schedules/policies) is handled by the adapter making as many
  requests as `@pagerduty/pdjs` needs to fully resolve a **single named**
  schedule/policy id the caller asked about — this feature does not need to
  enumerate *all* schedules/policies in an account, only resolve specific ids
  a caller supplies, which keeps pagination handling minimal and matches how
  `readOnCall` is already scoped by explicit ids.
- No new integration-test (Testcontainers) suite is required — this is a pure
  library-level adapter change with an injectable client seam, exactly like
  the existing `readOnCall` operation, which is unit-tested only.
