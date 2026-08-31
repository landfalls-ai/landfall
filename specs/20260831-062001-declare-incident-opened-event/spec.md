# Feature Specification: Manual Declare Appends `incident.opened`

**Feature Branch**: `20260831-062001-declare-incident-opened-event`
**Created**: 2026-08-31
**Status**: Draft (revised post senior-design-review — see Revision Note at end)
**Input**: User description: "Fix DeclareIncidentButton's manual-declare path so it appends an
incident.opened timeline event when a user manually declares an incident, so incidents created
this way are not event-less forever (status/severity null in every downstream fold). Source
issue: landfalls-ai/landfall#2107."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A manually-declared incident has a real status from the moment it exists (Priority: P1)

A responder clicks "+ Declare incident" on the org dashboard (`DeclareIncidentButton`) — the
product's primary, most-used way an incident comes into existence. Today `POST
/o/:slug/incidents` returns an incident with an empty timeline (`lastSeq: -1`) and the responder
is dropped straight into the war room. Every downstream fold that derives `status`/`title` from
the timeline (`incident-events.ts`'s `applyEvent`, `libs/org-metrics`' per-incident fold, the
org-metrics rollup's persisted `IncidentMetrics.status`, and any other consumer of the event
stream) sees nothing to fold, so `status` stays `null` — not "open", not anything — for the rest
of that incident's life, unless some later unrelated event happens to set it. This story makes
**exactly this one call path** (the controller endpoint the dashboard button hits) append a real
`incident.opened` event as part of creating the incident, so the fold has something to apply from
the first read. `severity` is a separate story — see the note at the end of this section.

**Why this priority**: This is the primary, highest-volume incident-creation path in the product
(more central than the trigger-ingest gap already tracked by #2101/#2104's sub-issues, which is
why this was filed as its own issue rather than folded into that epic). Every org-level metric,
analytics event, and incident-state read that keys off `status` is silently wrong for every
manually-declared incident until this is fixed.

**Independent Test**: Declare an incident via the dashboard button (or call `POST
/o/:slug/incidents` directly) and read back the incident — `status` reads `"open"` immediately
after creation, from every read surface (the create response itself, the list endpoint, the state
endpoint, and the metrics rollup), with no further timeline events required. Fully testable
without any other feature in flight.

**Acceptance Scenarios**:

1. **Given** an org member on the org dashboard, **When** they click "+ Declare incident", **Then**
   the created incident's timeline contains an `incident.opened` event at seq 0, and `status` is
   `"open"` (not `null`) in the `POST` response body itself, not only in a later read.
2. **Given** the same declare action, **When** the org's operational metrics rollup
   (`GET /o/:slug/metrics`, backed by `libs/org-metrics`) is read, **Then** the incident is counted
   in `byStatus` under a real status key (`open`), not silently dropped for having a `null` status.
3. **Given** an incident declared before this change already exists with zero timeline events,
   **When** its state is read after this change ships, **Then** its `status` is unaffected (this
   feature changes the creation path going forward; it does not backfill history — see
   Assumptions).

**Note on `severity`**: `severity` is deliberately NOT forced to a fabricated default. Reading the
live fold (`applyEvent`'s `incident.opened` case) shows `severity` is set only when the event's own
payload carries one; a freshly-declared incident nobody has triaged yet has no real severity to
report, and the dashboard already renders that correctly today (`incident.severity && <Badge>…`
— no badge, not a broken one). Inventing a value (e.g. "unknown") would misrepresent an untriaged
incident as assessed, which is worse than the current honest `null`, and severity is exactly the
kind of judgment call Principle V reserves for a human decision (`severity.changed`), not a
system default. This feature's scope is `status` only; `severity` staying `null` until a human
sets it is correct behavior, not a residual bug.

---

### User Story 2 - Every other incident-creation path is byte-for-byte unaffected (Priority: P1)

`IncidentsService.create()` is shared by five call paths, not one: the dashboard's declare
endpoint (`IncidentsController.create()`), the trigger-ingest gateway
(`TriggersService.ingest`), self-monitoring incident creation (`SelfmonService`), the first-run
guided demo (`DemoSeedService`), and the org-dashboard's own bulk demo-incident seeder
(`IncidentsService.seedDemoIncidents()`). Four of those five append their own event(s)
*immediately* after calling `create()`, each with a **hardcoded** `expectedSeq` starting at `0` —
i.e. each already assumes it is appending to a still-empty timeline. This story exists to make
absolutely certain the fix for User Story 1 changes behavior on exactly one of the five paths and
leaves the other four provably untouched, since getting this wrong doesn't fail loudly — it
manifests as a silently-caught `ConflictException` (`seedDemoIncidents`'s per-incident `catch`) or
a 409 a real user or webhook retries into (trigger/selfmon), either of which is worse than today's
bug.

**Why this priority**: Equal priority to User Story 1, not a lesser one — a fix that closes the
`status: null` gap for manual declares while silently corrupting demo-incident seeding, or
breaking trigger/selfmon ingestion, is not a net improvement. Both stories must ship together.

**Independent Test**: Run the existing test suite for each of the four other paths
(`demo-seed.service.spec.ts`, the trigger-ingest specs, any `selfmon.service` coverage, and a new
test exercising `seedDemoIncidents()`) and confirm each path's first self-appended event still
lands at the exact same seq it does today.

**Acceptance Scenarios**:

1. **Given** `DemoSeedService.seedFirstRunDemo()`/`startDemo()` (which hardcode `expectedSeq: 0`
   for `demo.marked` right after `create()`), **When** this change ships, **Then** that append
   still succeeds at seq 0, exactly as before.
2. **Given** `TriggersService.ingest` (which hardcodes `expectedSeq: 0`/`1` for
   `incident.triggered`/`severity.proposed`) and `SelfmonService` (`expectedSeq: 0` for its own
   marker event), **When** this change ships, **Then** both still succeed at their existing seqs,
   unchanged.
3. **Given** `IncidentsService.seedDemoIncidents()` (which calls `create()` with no special
   argument, then appends each demo incident's own scripted `incident.opened` at seq 0), **When**
   this change ships, **Then** it is COMPLETELY UNAFFECTED — this is the path a naive `source ===
   'manual'` gate would have broken, since this internal caller's `source` also defaults to
   `'manual'` (see Assumptions for why the fix does not key on `source` at all).

---

### Edge Cases

- What happens if the `incident.opened` append fails after the incident row itself is already
  committed (e.g. a transient DB error between the two writes)? The incident row would then exist
  with zero events, reproducing exactly the bug this feature fixes for one unlucky request. The
  append MUST happen in the same transaction as the incident/metrics-row creation so this can't
  happen as a partial failure — see FR-002.
- What happens to the `title` field, which `incident.opened`'s payload can carry but the manual
  declare flow does not currently collect a title for? It stays `null`, exactly as today — this
  feature does not add a title-entry step to the declare flow (out of scope; see Assumptions).
- **What distinguishes "the dashboard's declare endpoint" from the other four `create()` callers,
  mechanically?** Not `source` (three of the five callers pass no `source` and get the same
  `'manual'` default — see User Story 2, scenario 3). The fix MUST use an explicit, narrow signal
  that only `IncidentsController.create()` provides — see FR-001/FR-003.
- **Does the newly-created incident's `status` actually update everywhere, or only in one read
  path?** A naive implementation (insert a raw timeline row with no further work) leaves the
  denormalized `Incident.status` column and the `IncidentMetrics.status` rollup column both still
  `null` — only a live re-fold of the full timeline (`GET .../state`) would show `"open"`, while
  the create response, the list endpoint, and the metrics rollup would still show `null`. That is
  a NEW inconsistency (three surfaces disagreeing) that is arguably worse than today's uniform
  `null`. FR-004 requires the fix to update every read surface, which means reusing the same
  refold-and-roll-up mechanism every other timeline append already goes through
  (`IncidentsService`'s existing `appendEventInTx`/`refreshProjections`/rollup-write path), not a
  bare insert. See `research.md` R1/R6, `data-model.md`.
- **Does this event reach the outbox/analytics bus like every other timeline event?** Yes — by
  reusing the existing append pipeline (previous bullet), `incident.opened` gets the same
  transactional-outbox `DomainEvent` enqueue every other append already gets, rather than being a
  special, silent exception. See `research.md` R6.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `IncidentsService.create()` MUST gain an explicit opt-in signal (e.g. an
  `opts.appendOpenedEvent` parameter, exact name decided at implementation) — NOT a check on the
  `source` parameter — that appends a real `incident.opened` timeline event (seq 0) as part of
  creating the incident, when and only when that signal is set.
- **FR-002**: `IncidentsController.create()` (the endpoint `DeclareIncidentButton` calls via `POST
  /o/:slug/incidents`) MUST be the ONLY caller that sets FR-001's opt-in signal. Every other
  existing internal caller of `create()` — `TriggersService.ingest`, `SelfmonService`,
  `DemoSeedService` (both `seedFirstRunDemo()` and `startDemo()`), and
  `IncidentsService.seedDemoIncidents()` itself — MUST continue to call `create()` exactly as
  today (no argument change), so all four keep producing a zero-event incident from `create()`
  alone, unaffected.
- **FR-003**: The `incident.opened` append MUST happen via the same mechanism every other
  timeline append in this codebase already uses (existence check, insert, full timeline refold,
  denormalized-column update, metrics-rollup write, outbox enqueue — i.e. reusing
  `appendEventInTxImpl`/`appendEventInTx` or an equivalent that provides all of those, not a bare
  `tx.timelineEvent.create()`), in the SAME database transaction as the incident row and
  `IncidentMetrics` row creation, so a partial failure can never leave a zero-event incident
  committed, and so `status` is genuinely reflected on every read surface, not only a live refold.
- **FR-004**: The projected `status` for a freshly-created, newly-declared incident MUST read
  `"open"` (not `null`) the instant creation completes, on EVERY read surface: the `POST
  /o/:slug/incidents` response itself, `GET /o/:slug/incidents` (list), `GET
  /o/:slug/incidents/:id/state`, and the `GET /o/:slug/metrics` rollup's `byStatus` breakdown —
  not only the live-refold state endpoint.
- **FR-005**: The newly-appended `incident.opened` event's payload MUST NOT carry a fabricated
  `severity` value. `severity` continues to project as `null` until a human sets one via
  `severity.changed` — this is correct, pre-existing behavior for an untriaged incident, not part
  of the bug being fixed (see the User Story 1 note on `severity`).
- **FR-006**: This change MUST NOT alter the public shape of `POST /o/:slug/incidents`'s request or
  response — it is a behavior fix inside an existing endpoint, not a contract change. Existing
  clients (the web app's `createIncident()`, the CLI, any other caller) continue to work unmodified.
- **FR-007**: Existing incidents that were created before this change ships, with zero timeline
  events, MUST NOT be retroactively modified by this feature (no backfill migration is in scope —
  see Assumptions). Their `status` remains `null` until and unless a later, separate effort
  backfills them.
- **FR-008**: Every existing automated test that creates an incident via `POST
  /o/:slug/incidents` and then appends its own next event at a hardcoded `expectedSeq` MUST be
  updated to account for the new seq-0 `incident.opened` event (i.e. its own first append shifts
  by one seq, and any assertion on exact event-type arrays/counts/`lastSeq` gains one entry) — this
  is a real, known, non-trivial diff surface (confirmed at ~13 integration spec files during
  planning; see `research.md` R2 for the concrete file list) and MUST be enumerated as its own set
  of tasks, not discovered mid-implementation.
- **FR-009**: New automated tests MUST assert: (a) `POST /o/:slug/incidents` alone (no further
  appends) yields `status: "open"` in the response body, the list endpoint, and the metrics
  rollup; (b) each of the four other `create()` callers (trigger, selfmon, demo-seed ×2 call
  sites, `seedDemoIncidents()`) is provably unaffected — its own first self-appended event still
  succeeds at its existing hardcoded seq, with no `ConflictException`.

### Key Entities

- **Incident**: existing entity; this feature changes only what happens at creation time for one
  specific caller — no new columns.
- **TimelineEvent** (`incident.opened`): existing event type, already defined in
  `INCIDENT_EVENT_TYPES` and already folded by `applyEvent`; this feature is the first production
  code path to actually append it for a human-declared incident.
- **IncidentMetrics**: existing entity; its `status`/`lastSeq` columns must reflect the new event
  via the existing rollup-write path (FR-003/FR-004), not be left stale.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of incidents created via the org-dashboard "+ Declare incident" action, going
  forward, have at least one timeline event (`lastSeq >= 0`) immediately after creation.
- **SC-002**: 100% of newly-declared incidents project a non-null `status` immediately after
  creation, on every read surface named in FR-004, verified by automated tests.
- **SC-003**: The org operational-metrics rollup's `byStatus` breakdown (`GET /o/:slug/metrics`)
  includes every newly-declared incident under a real key (`open`), with zero incidents silently
  excluded for having a `null` status — verified by an INTEGRATION test hitting the real endpoint
  (a pure-function unit test of the rollup fold alone is not sufficient evidence, since the bug
  this fixes is in whether the `IncidentMetrics` row's `status` column ever gets written, not in
  the fold's own logic, which was already correct). `bySeverity` correctly continues to exclude
  it, since it genuinely has no severity yet — that is not this bug.
- **SC-004**: Zero unintended regressions in the trigger-ingest, self-monitoring, and demo-seed
  (both call sites) test suites, and in `IncidentsService.seedDemoIncidents()`'s behavior — each
  verified to still succeed at its existing hardcoded seq (FR-009b). Separately, and explicitly
  NOT a regression: every existing test that creates an incident via `POST /o/:slug/incidents`
  and asserts a specific seq/count/event-array on what follows is EXPECTED to need a one-seq
  update (FR-008) — SC-004 is about behavioral intent staying correct, not about the literal test
  files being unmodified.

## Assumptions

- This feature fixes the *creation* path only. Backfilling `status` for the (potentially large)
  population of already-existing zero-event incidents is explicitly out of scope and is a
  separate, follow-on decision — the product has run for a long time with this gap, and a backfill
  touches every existing tenant's data, which deserves its own review rather than riding along with
  this fix.
- The manual-declare flow does not currently collect a title or severity from the user at
  declare-time (it's a single-click action, "+ Declare incident" with no form) — this feature does
  not add one, and does not fabricate either: both `title` and `severity` stay `null` after this
  change, exactly as before. Only `status` changes, from `null` to `"open"`.
- **The fix does NOT key on the `source` parameter.** The spec's first draft proposed gating on
  `source === 'manual'`, on the (incorrect) assumption that `'manual'` uniquely identifies the
  dashboard's declare action. Live-source verification during the mandatory senior design review
  found `IncidentsService.seedDemoIncidents()` (the org-dashboard's *separate* bulk demo-incident
  seeder, distinct from `DemoSeedService`'s first-run seed) also calls `create()` with no `source`
  argument — the same `'manual'` default — and then appends each demo incident's own scripted
  `incident.opened` at a hardcoded seq 0. A `source`-keyed gate would have silently broken this
  path (each seeded demo incident's real event colliding with the new synthetic one, the failure
  swallowed by that method's own per-incident `catch`). The fix instead uses an explicit opt-in
  only the dashboard's controller endpoint sets (FR-001/FR-002) — see `research.md` R5.
- The demo-seed path (`DemoSeedService`), the trigger-ingest path, the self-monitoring path, and
  `seedDemoIncidents()` are all deliberately left OUT of this fix's behavioral scope (none of them
  gain a new event) — but all four are IN scope for verification, since the redesigned mechanism
  (an explicit opt-in rather than a `source` check) is specifically chosen to make "leaving them
  alone" a structural guarantee rather than a hope. Each already has, or gains, a regression test
  proving it (FR-009b).
- Updating the ~13 existing integration test files that will need a one-seq adjustment (FR-008) is
  in scope for this feature's implementation — it is mechanical (bump a hardcoded number, extend
  an asserted array by one entry) but real, non-optional work, not a follow-on. `tasks.md`
  enumerates the affected files individually rather than leaving them to be discovered during
  implementation.

## Revision Note (senior design review, 2026-08-31)

This spec's first draft (gating on `source === 'manual'`, appending via a bare
`tx.timelineEvent.create()`) failed the mandatory senior design review required by this repo's
constitution (v1.3.0) before `/speckit.tasks`. Two must-fix defects were found by checking the
draft's claims against live source rather than trusting internal consistency alone:

1. A fifth `create()` caller, `IncidentsService.seedDemoIncidents()`, was missed entirely — it
   defaults to `source: 'manual'` (the same value the draft's gate keyed on) and would have had
   its own real demo-incident events collide with the newly-inserted one, silently, since its
   error handling swallows the resulting `ConflictException` per incident.
2. The chosen append mechanism (a bare insert) cannot actually satisfy this spec's own FR-004 (all
   read surfaces reflect the new status) or SC-003 (the metrics rollup picks it up) — both the
   denormalized `Incident.status` column and the `IncidentMetrics` rollup row are populated only by
   the existing refold/rollup-write path (`refreshProjections`), which a bare insert bypasses.

Both are corrected above (opt-in signal instead of `source` gate; reuse of the existing append
pipeline instead of a bare insert). The review also found the original research's citation for
excluding the trigger path (two unit tests it claimed would break) was factually wrong — those
tests mock the append call and never exercise `create()` — though its CONCLUSION (exclude the
trigger path) was independently confirmed correct via the actual load-bearing evidence
(`triggers.service.ts`'s own hardcoded `expectedSeq: 0`/`1`, and `selfmon.service.ts`'s hardcoded
`expectedSeq: 0`, neither of which the first draft had even discovered `selfmon.service.ts` was a
`create()` caller at all). See `research.md`'s R2/R5/R7 for the full corrected trail.
