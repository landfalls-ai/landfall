# Phase 0 Research: Declare-incident path always opens a real timeline

All findings below were verified by reading the live source on `dev` (2026-08-31), not assumed.

## R1 — Confirming the reported gap

`apps/web/src/features/org/DeclareIncidentButton.tsx` calls `createIncident(slug)`
(`apps/web/src/api/incidents.ts:96`) → `POST /o/:slug/incidents` →
`IncidentsController.create()` (`incidents.controller.ts:66-71`, doc comment: *"Create an incident
with an empty ordered timeline"* — deliberate at the time it was written, feature 019c; the same
line appears in `libs/contracts/src/dto/incidents.ts:4` and the generated
`libs/contracts/src/client/api-types.ts:727`) → `IncidentsService.create()`
(`incidents.service.ts:175-251` — this method's own docblock, lines 163-174, makes no such claim
about emptiness). **These three comments become inaccurate once this feature ships and MUST be
updated as part of implementation** (the generated `api-types.ts` copy via OpenAPI regeneration,
not a hand edit — see tasks.md).

`create()`'s inner `createIncident(tx)` closure (lines 184-212) does exactly two writes: bump the
org's `incidentCounter` and insert the `Incident` row, then insert an `IncidentMetrics` row seeded
`lastSeq: -1n`. No `TimelineEvent` row is ever written by this method. Confirmed: `grep` for
`incident.opened` across `apps/core-api/src` finds it referenced only in
`incident-events.ts`'s fold `case` (dormant on this path — nothing ever appends the event it
handles), `incidents.service.ts:358-363`'s payload-stamping helper (only stamps a field onto
whatever payload a caller already supplies — never itself a source of an append), and test
fixtures.

Every fold that turns a timeline into a status/severity has nothing to iterate:
`libs/org-metrics/src/metrics.ts::computeIncidentMetrics`'s `for` loop body never executes, so
`status`/`severity` stay at their initial `null` (metrics.ts:51-52); the loop's OWN comment
documents `status`/`severity` are set only inside the `incident.opened`/`status.changed`/
`severity.changed` branches. `apps/core-api/src/incidents/incident-events.ts::applyEvent` is
likewise never invoked — the live incident-state projection stays at `emptyState()`
(`incident-events.ts:142-158`), where `status`/`severity` are also `null`.

## R2 — Why this is NOT the same gap as the (superseded) trigger-incident fold story

GitHub issue #2104 (story under epic #2101, now closed as a duplicate of #2038 — not yet
implemented) is about a **different, narrower** gap: a trigger-created incident already has one
event (`incident.triggered`) on its timeline; `incident-events.ts`'s fold already defaults
`status` to `"open"` off that event's mere presence (`incident-events.ts:247-258`, feature 040's
"additive repair"), but `libs/org-metrics/src/metrics.ts::computeIncidentMetrics` has no
equivalent `incident.triggered` branch, so ONE SPECIFIC FOLD (`computeIncidentMetrics`) still
reads `status: null` for such an incident even though the OTHER fold (`applyEvent`) already
gets it right.

The gap in *this* feature is categorically different and cannot be fixed the same way: a
manually-declared incident has **zero** events, full stop. There is nothing for either fold to
default off of — `computeIncidentMetrics`'s loop and `applyEvent`'s reduction both simply never
run. A fold-side default (e.g. "treat an incident with no events as open") is possible in
principle but would (a) need to be added independently to at least two folds
(`computeIncidentMetrics` AND `applyEvent`, and any future third reader), forever, for every
future reader, and (b) still leave the timeline itself — the thing Principle IV names as the
actual source of truth — empty. Writing a real event once, at creation, fixes it for every
current and future reader in one place. This is why the issue names appending a real event as
the *preferred* fix over a compensating default (spec.md's Assumptions).

## R3 — The reuse hazard: `IncidentsService.create()` has 6 call expressions across 5 files; only 1 needs the fix

**Correction (senior design review, 2026-08-31)**: the first draft of this research undercounted
the callers by one and got `SelfMonService`'s call path wrong. Corrected table, verified against
live source:

| Call site | `source` arg | What it does immediately after `create()` returns |
|---|---|---|
| `IncidentsController.create()` (`incidents.controller.ts:70`) | default `'manual'` | **Nothing.** This is the one gap. |
| `TriggersService.ingest()` (`triggers.service.ts:465,469` — two call expressions, with and without a same-tx `afterCreate`) | `'trigger'` | Always appends `incident.triggered` (seq 0) then `severity.proposed` (seq 1), unconditionally, in every call shape. |
| `SelfMonService.reconcile()` (`selfmon.service.ts:332`) | `'trigger'` | **Calls `IncidentsService.create()` directly — it does NOT go through `TriggersService.ingest()`.** (The first draft of this research claimed it did; verified false by reading `selfmon.service.ts` directly.) It then hardcodes four appends at fixed sequence numbers immediately after: `incident.triggered` @0, `severity.proposed` @1, `selfmon.marked` @2, and a raise/notification append @3 (`selfmon.service.ts:344-380`). |
| `DemoSeedService.seedDemoIncident()` (`demo-seed.service.ts:86-96`) | `'demo'` | Always appends `demo.marked` (seq 0) immediately after. |
| `IncidentsService.seedDemoIncidents()` (`incidents.service.ts:607-624`, feature 019c bulk seeding) | default `'manual'` (**same as the controller!**) | Always appends a full scripted event list starting at `expectedSeq: 0` in a loop right after `create()` returns. |

**This is the load-bearing finding for the design**: `source` alone cannot distinguish "the one
caller that needs an auto-appended opening event" from "the other callers that already supply
their own seq-0 event" — two of which (`SelfMonService`, `seedDemoIncidents`) don't even share a
`source` value that would let a `source`-keyed rule single them out safely (`SelfMonService` uses
`'trigger'`, same as the correctly-handled `TriggersService`; `seedDemoIncidents` uses the same
default `'manual'` as the one caller that DOES need the fix). If a fix is added unconditionally
inside `create()` keyed only on `source`, **both** `SelfMonService`'s and `seedDemoIncidents`'s own
first hardcoded/scripted `expectedSeq: 0` append would collide with an event this fix already
wrote at seq 0 and fail on the UNIQUE(incident_id, seq) constraint (`incidents.service.ts:254-
261`'s documented optimistic-concurrency behavior, surfaced as a `ConflictException` — see R4a) —
silently breaking Landfall's own self-monitoring alert pipeline and the bulk demo-incident seeding
path, which is exactly the FR-004 regression this spec forbids. (The first draft of this research
found the `seedDemoIncidents` hazard but missed the `SelfMonService` one — corrected here per the
design review; this is precisely why FR-008 now also requires an enumerable/structural check
rather than a one-time inspection.)

**Decision**: give `create()` an explicit, narrow opt-out (`opts.appendOpeningEvent`, default
`true`) rather than keying behavior off `source` at all. The four existing callers that already
append their own opening event(s) — `TriggersService.ingest()` (both call expressions),
`SelfMonService.reconcile()`, `DemoSeedService.seedDemoIncident()`, and `seedDemoIncidents()` —
each pass `{ appendOpeningEvent: false }` explicitly, preserving their exact current behavior
(FR-004, SC-003). `IncidentsController.create()` needs **no change at all** — its call
(`this.incidents.create(slug, actor)`) already uses every default, so it picks up the fix for
free, and so does any future caller that doesn't know to opt out (FR-008) — which is exactly the
property that makes an unenumerated caller a silent production break rather than a compile error,
hence FR-008's added structural-test requirement (see tasks.md).

## R4 — Where to append it, and what payload

`appendEventInTx(tx, tenantId, incidentId, dto, actorType, actorId)` (`incidents.service.ts:322-
427`) is the shared, transaction-scoped append core every public append method already funnels
through (`appendEvent`/`appendSystemEvent`/`appendEventInTx` itself, used directly by
`PostgresContextDriver` per its own docblock). It already:

- stamps the incident's per-org `number` into an `incident.opened` payload specifically
  (lines 358-363) — exactly the field `IncidentState.number` and `computeIncidentMetrics` expect;
- refolds projections and persists the `IncidentMetrics`/`Incident` read-model row in the SAME
  transaction (`refreshProjections`, line 380);
- enqueues the outbox event, which `libs/events/src/outbox-relay.worker.ts` later relays to NATS
  for projection/analytics-style consumers.

**Correction (senior design review, 2026-08-31)**: the first draft of this research claimed the
outbox enqueue is what makes room members watching live see the opened line. That is wrong.
Live, in-room realtime fan-out is `this.realtime.publishIncidentEvent(...)`
(`incidents.service.ts:461`), called from **`appendInternal`** (the public `appendEvent`/
`appendSystemEvent` wrapper) — not from `appendEventInTx` itself. Calling `appendEventInTx`
directly from inside `create()`'s transaction, as this plan does, does NOT publish a live realtime
event. This is practically harmless (nobody is in a war room for an incident that is still mid-
creation), but the implementer should not expect a live "opened" line to appear the way one does
for a trigger/demo incident's later events, which go through the public `appendEvent`/
`appendSystemEvent` methods and do publish. If that live-fan-out behavior is ever wanted for the
opening event too, it is a separate, explicit addition, not something this call gets for free.

Relatedly: `appendInternal` is also where a `UNIQUE(incident_id, seq)` violation (Prisma P2002) is
caught and translated to a `ConflictException`/409 (`incidents.service.ts:446-456`).
`appendEventInTx` itself does not do this translation. By design (R3), no caller of this new
append inside `create()` should ever hit that collision — but if the opt-out bookkeeping in R3
were ever wrong for a given caller, the failure would surface as a raw, untranslated Prisma error
from inside the creation transaction, not a clean 409. The structural test required by FR-008
(tasks.md) is the guard against that ever happening, not error-translation at this call site.

`create()`'s inner `createIncident(tx)` closure already has `tx`, `tenantId`, and the newly
created `incident.id`/`incident.number` in scope — calling `appendEventInTx` from inside that
same closure (after the `IncidentMetrics` insert, before the closure returns) makes the
incident row and its opening event commit atomically: it is never possible to observe an incident
that exists but has an empty timeline on this path, closing the gap completely rather than
narrowing the window.

**Payload**: `{ status: 'open' }` only. No `severity` key (Assumptions: severity stays unset,
mirroring the deliberate precedent that a trigger's `severity.proposed` is never auto-promoted —
`incident-events.ts:242-246`'s comment on that exact precedent). No `title` key (Assumptions: the
declare button collects no title; the existing display-id fallback is unaffected either way).
`number` is added automatically by the existing stamping logic — the caller need not set it.

**Actor**: `actorType: 'human'`, `actorId: actor` — the same actor already passed into `create()`
and already recorded as the incident's creator via `analytics.capture(...)`
(`incidents.service.ts:246`), consistent with FR-007 and with how every other human-declared
timeline event is attributed.

## R4a — `create()`'s own return value goes stale unless it's rebuilt post-append

`create()` currently returns `this.toIncidentView(incident, org.name)` (line 250) built from the
`incident` row as captured from `tx.incident.create(...)` (line 194) — i.e. `status: null`,
before any append. `refreshProjections` (invoked by the new append, inside the same transaction)
writes the folded `status`/`severity`/`title` back onto the `Incident` row via `tx.incident.update`
(`incidents.service.ts:874-892`) — but that write happens on a value `create()` never re-reads
before returning. Left as-is, `POST /o/:slug/incidents` would respond with a self-inconsistent
`{ status: null, ... }` for the very incident whose timeline now unambiguously says "open" — a
`GET` immediately after would show `status: 'open'`. Masked for `DeclareIncidentButton.tsx` (it
reads only `incident.id` before navigating) and masked for `OrgDashboardPage.tsx:207`'s
`{incident.status ?? 'open'}` render fallback, but it violates FR-002's "resolve immediately, no
further action required" more literally than either UI happens to expose today, and a future API
consumer of the create response should not have to know to re-fetch.

**Decision**: when the opening event is appended, `create()` must build its returned view from the
state *after* the append — either by re-reading the row inside the same transaction after
`appendEventInTx` returns, or by taking the `status`/`severity`/`title` `appendEventInTx` already
computed (it returns the folded `state` internally to `appendEventInTxImpl`'s caller chain) rather
than the pre-append `created` row. This keeps the create endpoint's own response consistent with
what an immediate follow-up `GET` will show, at zero extra cost (the row is already being read/
written by `refreshProjections` in the same transaction).

## R5 — Non-goals confirmed against source

- **Backfill**: no code path today re-folds a historical incident's timeline except the one-time
  lazy backfill already in `getOrgMetrics` (`incidents.service.ts:748-771`, triggered only when an
  `IncidentMetrics` row is missing, not when its `status`/`severity` are merely `null`). This
  feature adds no new backfill mechanism, matching FR-005 — a genuinely empty existing timeline
  stays exactly as empty as it is today.
- **`OrgDashboardPage.tsx:207`'s `{incident.status ?? 'open'}`**: this client-side fallback (the
  incident-listing tile) already masks the null-status symptom visually for that one screen; it is
  unrelated to and unaffected by this fix, and is not evidence the underlying gap doesn't matter —
  `byStatus`/`bySeverity` aggregation and analytics have no equivalent per-item fallback.

## R6 — Test-migration inventory (senior design review, 2026-08-31; this section did not exist in
the first draft and is required by FR-009)

The established pattern across the existing integration suite is: `POST /o/:slug/incidents`
(via each test's `createIncident(...)` helper), then append the test's own first event at
`expectedSeq: 0`. After this fix, sequence 0 is already taken by the auto-appended
`incident.opened` on every one of these creation calls (none of them are `SelfMonService`/
`TriggersService`/`DemoSeedService` calls, so none opt out) — every one of the following
first-append calls would return 409 unless updated to append at sequence 1 (or compute the next
free sequence dynamically) instead of hardcoding 0:

| File | Lines (create / first append at seq 0) |
|---|---|
| `apps/core-api/test/integration/incidents.integration-spec.ts` | 29-33 / 53-56 |
| `apps/core-api/test/integration/metrics.integration-spec.ts` | 20 / 34, 38 |
| `apps/core-api/test/integration/incidents-list.integration-spec.ts` | 25-26 / 28-29 |
| `apps/core-api/test/integration/incident-number.integration-spec.ts` | 34 / 80 |
| `apps/core-api/test/integration/incident-pagination.integration-spec.ts` | 42 / 47 |
| `apps/core-api/test/integration/realtime.integration-spec.ts` | 89 / 127 |
| `apps/core-api/test/integration/realtime-split.integration-spec.ts` | 86 / 127 |
| `apps/core-api/test/integration/lifecycle-emails.integration-spec.ts` | 73 / 83 |
| `apps/core-api/test/integration/resilience.integration-spec.ts` | 52 / 64 |
| `apps/core-api/test/integration/mcp-connector.integration-spec.ts` | 399/431/775 / 438/782/883 |

Two of these need more than a sequence-number bump:

- **`incidents.integration-spec.ts:98-101`** is a test *of* the 409-on-stale-seq behavior itself
  ("rejects a stale expectedSeq with 409 (append-only concurrency)"), whose comment explains the
  409 by "seq 0 was already taken by the opened event **we** appended" — after this fix, seq 0 is
  taken by the *auto*-appended opening event instead, one step earlier than the test currently
  stages it. The test's assertion (a repeat of an already-used seq returns 409) still holds; only
  its setup and comment need updating to match the new starting point.
- **`incident-metrics-projection.integration-spec.ts:84-146`**, particularly the "event-less"
  case around lines 99-100 (`await createIncident(token, slug); // Event-less`,
  `expect(projected.totalIncidents).toBe(3); // resolved, ack, event-less`): this test exists
  specifically to exercise the projection's lazy-backfill fold (R5) over an incident with a
  **genuinely empty** timeline. After this fix, `createIncident()` (the public API) can no longer
  produce that state — every incident it creates has at least one event. The test's "event-less"
  case must be re-derived from a **pre-existing/historical** incident instead (e.g. constructing
  the `Incident`+`IncidentMetrics` rows directly against the test database the way this fix's own
  FR-005/Assumptions describe such incidents as continuing to exist), not by calling the ordinary
  creation API. This is a real, if small, redesign of that one test case, not a mechanical
  seq-number edit.

Also, mock-based unit specs that assert `create()`'s exact call arguments break once a new
caller passes a 5th (`opts`) argument:

- **`apps/core-api/src/demo/demo-seed.service.spec.ts:65`**:
  `expect(create).toHaveBeenCalledWith('acme', 'user-1', undefined, 'demo')` — must become
  `expect(create).toHaveBeenCalledWith('acme', 'user-1', undefined, 'demo', { appendOpeningEvent: false })`
  once `demo-seed.service.ts:86` is updated (R3). The same class of assertion should be checked
  for at the `TriggersService`/`SelfMonService` opt-out call sites' own existing unit/integration
  coverage while making those changes.

None of this contradicts SC-003/SC-004 (zero *behavioral* change for these paths) — it is the
mechanical cost of the fact that the manual-declare path's own post-create sequence-0 assumption,
which this suite happened to also exercise on every OTHER path's tests via the same shared
`createIncident()` test helper, is exactly what FR-009 accepts changing.
