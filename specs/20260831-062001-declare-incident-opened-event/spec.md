# Feature Specification: Manual Declare Appends `incident.opened`

**Feature Branch**: `20260831-062001-declare-incident-opened-event`
**Created**: 2026-08-31
**Status**: Draft
**Input**: User description: "Fix DeclareIncidentButton's manual-declare path so it appends an
incident.opened timeline event when a user manually declares an incident, so incidents created
this way are not event-less forever (status/severity null in every downstream fold). Source
issue: landfalls-ai/landfall#2107."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A manually-declared incident has a real status from the moment it exists (Priority: P1)

A responder clicks "+ Declare incident" on the org dashboard (`DeclareIncidentButton`) — the
product's primary, most-used way an incident comes into existence. Today `createIncident` returns
an incident with an empty timeline (`lastSeq: -1`) and the responder is dropped straight into the
war room. Every downstream fold that derives `status`/`title` from the timeline
(`incident-events.ts`'s `applyEvent`, `libs/org-metrics`' per-incident fold, and any other consumer
of the event stream) sees nothing to fold, so `status` stays `null` — not "open", not anything —
for the rest of that incident's life, unless some later unrelated event happens to set it. This
story makes the manual-declare path append a real `incident.opened` event as part of creating the
incident, so the fold has something to apply from the first read. `severity` is a separate story —
see the note at the end of this section.

**Why this priority**: This is the primary, highest-volume incident-creation path in the product
(more central than the trigger-ingest gap already tracked by #2101/#2104's sub-issues, which is
why this was filed as its own issue rather than folded into that epic). Every org-level metric,
analytics event, and incident-state read that keys off `status` is silently wrong for every
manually-declared incident until this is fixed.

**Independent Test**: Declare an incident via the dashboard button (or call `POST
/o/:slug/incidents` directly) and read back the incident's projected state — `status` reads
`"open"` immediately after creation, with no further timeline events required. Fully testable
without any other feature in flight.

**Acceptance Scenarios**:

1. **Given** an org member on the org dashboard, **When** they click "+ Declare incident", **Then**
   the created incident's timeline contains an `incident.opened` event at seq 0, and the incident's
   projected `status` is `"open"` (not `null`).
2. **Given** the same declare action, **When** the org's operational metrics rollup
   (`libs/org-metrics`) folds that incident, **Then** the incident is counted in `byStatus` under a
   real status key (`open`), not silently dropped for having a `null` status.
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

### User Story 2 - The war room's own incident-state read never regresses (Priority: P2)

The war room UI, the realtime push on incident creation, and any other consumer already reading
`IncidentView`/`IncidentState` for a freshly-created incident must keep working exactly as before,
now additionally seeing a non-null `status` rather than it behaving differently based on whether
some *other* code path happens to append a later event first.

**Why this priority**: A silent regression in the primary create-and-navigate flow (used on every
single declare, several times a day per active org) would be worse than the bug it fixes. This is
a correctness/no-regression check on User Story 1's change, not a separate feature.

**Independent Test**: Run the existing incident-creation integration/unit suite unmodified, plus a
new assertion on the returned `IncidentView`'s `status` immediately after `POST
/o/:slug/incidents` returns 201.

**Acceptance Scenarios**:

1. **Given** the create endpoint is called, **When** it returns 201, **Then** the response body's
   `status` is `"open"` and every field that was already populated before this change (id, number,
   tenantId, createdAt, …) is unchanged.
2. **Given** the demo-seed path (`DemoSeedService`) and the trigger-ingest path
   (`TriggersService.ingest`) both call incident creation with their own `source`, **When** this
   change ships, **Then** neither path's behavior changes at all — including seq numbers of their
   own subsequent appends — since `create()` only appends `incident.opened` when
   `source === 'manual'` (FR-003).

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
- What happens for the two other existing internal callers of `IncidentsService.create()` (the
  demo-seed path and the trigger-ingest path)? Both are deliberately EXCLUDED from this new
  append, each for its own load-bearing seq reason:
  - `source: 'trigger'` — `TriggersService.ingest`'s own docblock already documents
    `incident.triggered` as "the first timeline event" (FR-002 of feature 002) at seq 0,
    `severity.proposed` at seq 1, and multiple existing tests (`opsgenie-link.spec.ts`,
    `pagerduty-webhook.spec.ts`) assert exact `expectedSeq` values and SQL lookups
    (`pagerduty.service.ts`, `github.service.ts`) filter `type = 'incident.triggered'` assuming it
    is present at all and first. It is also not actually broken the same way today — feature 040's
    T006a additive repair already folds a default `status: 'open'` from `incident.triggered`
    itself, which is exactly why #2107 was filed as a separate, more central issue than
    #2101/#2104's trigger-path sub-issues.
  - `source: 'demo'` — `DemoSeedService.seedFirstRunDemo()` calls `incidents.create()` and then
    `incidents.appendEvent(..., { type: 'demo.marked', expectedSeq: 0, ... })` with a **hardcoded**
    `expectedSeq: 0` (`demo-seed.service.ts`, asserted verbatim by `demo-seed.service.spec.ts`).
    Silently inserting `incident.opened` at seq 0 inside `create()` for this source would make that
    hardcoded append collide with an already-taken seq and fail every demo seed with a 409. Fixing
    that would mean also touching `DemoSeedService`'s seq computation — a second service's tested
    behavior — to fix a bug the issue never named. Out of scope; see FR-001/FR-003.
  Both exclusions mean this feature's actual surface is narrower than "every internal caller of
  `create()`": it fixes exactly the path #2107 named, `source: 'manual'`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `IncidentsService.create()` MUST append a real `incident.opened` timeline event (seq
  0) as part of creating an incident, for `source: 'manual'` only, so that the manual-declare path
  can never produce an incident with zero timeline events.
- **FR-002**: The `incident.opened` append MUST happen in the same database transaction as the
  incident row and `IncidentMetrics` row creation, so a partial failure can never leave a
  zero-event incident committed (mirrors the existing all-or-nothing creation transaction).
- **FR-003**: `source: 'trigger'` and `source: 'demo'` MUST both be excluded from FR-001's new
  append — `create()` appends `incident.opened` only when `source === 'manual'`. The trigger-ingest
  path already appends its own `incident.triggered` (seq 0) immediately after `create()` returns,
  and existing code/tests depend on that being the first event on the timeline; it is also not
  affected by the bug this spec fixes (feature 040's additive-repair fold already gives it a
  non-null `status`). The demo-seed path's own next append
  (`DemoSeedService`'s `demo.marked`) hardcodes `expectedSeq: 0`, asserted by its own existing
  test — appending anything before it would break demo seeding outright (see Edge Cases).
- **FR-004**: The projected `status` for a freshly-created, newly-declared incident MUST read
  `"open"` (not `null`) the instant creation completes, with no further timeline events required.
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
- **FR-008**: The fix MUST be exercised by automated tests asserting that
  `IncidentsService.create()` (or the controller endpoint it backs) results in a non-empty
  timeline (`lastSeq >= 0`) and a non-null projected `status`, for the `manual` source path that
  motivated this issue — plus regression tests confirming `source: 'trigger'` and `source: 'demo'`
  are both unaffected: `create()` alone still yields a zero-event incident for each, exactly as
  before, with the trigger-ingest path's and `DemoSeedService`'s own subsequent appends unchanged
  in type or seq (in particular, `DemoSeedService`'s hardcoded `expectedSeq: 0` for `demo.marked`
  keeps succeeding, not colliding with a seq `create()` already took).

### Key Entities

- **Incident**: existing entity; this feature changes only what happens at creation time — no new
  columns.
- **TimelineEvent** (`incident.opened`): existing event type, already defined in
  `INCIDENT_EVENT_TYPES` and already folded by `applyEvent`; this feature is the first production
  code path to actually append it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of incidents created via the org-dashboard "+ Declare incident" action, going
  forward, have at least one timeline event (`lastSeq >= 0`) immediately after creation.
- **SC-002**: 100% of newly-declared incidents project a non-null `status` immediately after
  creation, verified by an automated test.
- **SC-003**: The org operational-metrics rollup's `byStatus` breakdown includes every
  newly-declared incident under a real key (`open`), with zero incidents silently excluded for
  having a `null` status (verified by an integration test that declares an incident and reads the
  rollup with no other events appended). `bySeverity` correctly continues to exclude it, since it
  genuinely has no severity yet — that is not this bug.
- **SC-004**: Zero regressions in the existing incident-creation, demo-seed, and trigger-ingest
  test suites — every existing test that asserts on event ordering, seq numbers, or the shape of
  `IncidentView` continues to pass unmodified (FR-003 keeps both the trigger and demo paths' seq
  ordering untouched by construction, not by updating their tests after the fact).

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
- The demo-seed path (`source: 'demo'`) has the identical zero-event-incident bug as the manual
  path (confirmed: it also never appends `incident.opened`), but is deliberately left OUT of this
  fix's scope: `DemoSeedService` hardcodes `expectedSeq: 0` for its very next append
  (`demo.marked`), so this feature would need to also change that hardcoded value (and its
  existing test's expectation) to include the demo path safely. That is a real, separate fix this
  spec chooses not to bundle in — #2107 named the manual-declare path specifically, and demo-seeded
  incidents are synthetic/excluded from product metrics already (`synthetic: true`), so the
  same-severity urgency this issue is about does not apply there. Tracked as a known follow-on gap,
  not silently dropped.
- The trigger-ingest path is deliberately left unchanged (FR-003) — this spec's research already
  established, against live source, that reopening its seq ordering isn't needed to fix the bug in
  #2107 and would risk the well-tested trigger/webhook seq-dependent paths for no benefit. This is
  a resolved decision, not an open question for `/speckit.plan` to re-litigate.
