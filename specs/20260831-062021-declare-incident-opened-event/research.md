# Phase 0 Research: Declare-incident path always opens a real timeline

All findings below were verified by reading the live source on `dev` (2026-08-31), not assumed.

## R1 — Confirming the reported gap

`apps/web/src/features/org/DeclareIncidentButton.tsx` calls `createIncident(slug)`
(`apps/web/src/api/incidents.ts:96`) → `POST /o/:slug/incidents` →
`IncidentsController.create()` (`incidents.controller.ts:66-71`) → `IncidentsService.create()`
(`incidents.service.ts:175-251`, doc comment: *"Create an incident with an empty ordered
timeline"* — deliberate at the time it was written, feature 019c).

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

## R3 — The reuse hazard: `IncidentsService.create()` has 4 call sites, only 1 needs the fix

`create()` is called from:

| Call site | `source` arg | What it does immediately after `create()` returns |
|---|---|---|
| `IncidentsController.create()` (`incidents.controller.ts:70`) | default `'manual'` | **Nothing.** This is the one gap. |
| `TriggersService.ingest()` (`triggers.service.ts:465,469`) | `'trigger'` | Always appends `incident.triggered` (seq 0) then `severity.proposed` (seq 1), unconditionally, in every call shape (with or without a same-tx `afterCreate`). |
| `SelfMonService` (`selfmon.service.ts:332`) | `'trigger'` | Calls into the same `TriggersService.ingest()` path — same guarantee as above. |
| `DemoSeedService.seedDemoIncident()` (`demo-seed.service.ts:86-96`) | `'demo'` | Always appends `demo.marked` (seq 0) immediately after. |
| `IncidentsService.seedDemoIncidents()` (`incidents.service.ts:607-624`, feature 019c bulk seeding) | default `'manual'` (**same as the controller!**) | Always appends a full scripted event list starting at `expectedSeq: 0` in a loop right after `create()` returns. |

**This is the load-bearing finding for the design**: `source` alone cannot distinguish "the one
caller that needs an auto-appended opening event" from "the other `'manual'`-source caller that
already supplies its own seq-0 event." If a fix is added unconditionally inside `create()` keyed
only on `source === 'manual'`, `seedDemoIncidents`' own first `appendEvent(..., { expectedSeq: 0,
... })` call would collide with an event this fix already wrote at seq 0 and fail on the
UNIQUE(incident_id, seq) constraint (`incidents.service.ts:254-261`'s documented optimistic-
concurrency behavior) — silently breaking the bulk demo-incident seeding path (feature 019c),
which is exactly the FR-004 regression this spec forbids.

**Decision**: give `create()` an explicit, narrow opt-out (`opts.appendOpeningEvent`, default
`true`) rather than keying behavior off `source` alone. The three existing callers that already
append their own opening event (`TriggersService.ingest()` via `source: 'trigger'`,
`DemoSeedService.seedDemoIncident()` via `source: 'demo'`, and `seedDemoIncidents()` — despite
sharing `'manual'` with the controller) each pass `{ appendOpeningEvent: false }` explicitly,
preserving their exact current behavior (FR-004, SC-003). `IncidentsController.create()` needs
**no change at all** — its call (`this.incidents.create(slug, actor)`) already uses every
default, so it picks up the fix for free, and so does any future caller that doesn't know to opt
out (FR-008).

## R4 — Where to append it, and what payload

`appendEventInTx(tx, tenantId, incidentId, dto, actorType, actorId)` (`incidents.service.ts:322-
427`) is the shared, transaction-scoped append core every public append method already funnels
through (`appendEvent`/`appendSystemEvent`/`appendEventInTx` itself, used directly by
`PostgresContextDriver` per its own docblock). It already:

- stamps the incident's per-org `number` into an `incident.opened` payload specifically
  (lines 358-363) — exactly the field `IncidentState.number` and `computeIncidentMetrics` expect;
- refolds projections and persists the `IncidentMetrics`/`Incident` read-model row in the SAME
  transaction (`refreshProjections`, lines 380 uses);
- enqueues the outbox event for realtime fan-out, so room members watching the (still-empty, but
  about to not be) incident see the same "opened" system-line every trigger/demo-created incident
  already shows.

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
