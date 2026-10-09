# Feature Specification: Scale Hardening — Rolled-Up Incident-Metrics Projection + Paginated Incident Listing

**Feature Branch**: `autopilot/slot-1` (spec authored unattended by the autopilot planning agent; implementation branch to be cut from this spec)
**Created**: 2026-08-02
**Status**: Implemented and merged (PR #182 — rolled-up incident-metrics projection + paginated incident listing). The "not implemented" this line used to carry was stale; corrected 2026-09-05.
**Input**: GitHub issue [#122](https://github.com/pickjonathan/landfall/issues/122) — "Scale hardening — rolled-up projections for org metrics and incident listing", filed from `specs/NEXT-SPEC.md` follow-up #6, `priority:p1`, `validated:accepted`. Flagged as a risk when 019b shipped: `getOrgMetrics` folds every incident's full timeline on every call, and incident listing returns all tenant incidents unpaginated. Both are full-tenant scans that degrade with event count and get more expensive to fix once the projections are load-bearing.

## Why now

The two read paths this feature changes are the two the org dashboard calls on every page load. Their
cost today is a function of **total events in the tenant**, and the platform appends events for chat
messages, agent findings, presence heartbeats, voice segments and vetting votes — so event count grows
with *activity*, not with incident count. One long war room can carry thousands of events; a year of
them makes the dashboard's first paint proportional to everything that has ever been said in the
organization.

Nothing about the current behaviour is *wrong*. This is a cost change, not a correctness change, and the
whole point is that it stays a cost change: the same numbers, the same ordering, from a derived
projection instead of a re-fold.

## Clarifications

### Session 2026-08-02

*(Run unattended by the autopilot planning agent; ambiguities resolved as informed decisions per
`.specify/autopilot/runbook.md` §Clarify. None is a genuine design-level fork with no reasonable
default, so none was escalated to `state.json.blockedOn`. The rejected alternatives are recorded in
[research.md](./research.md).)*

- Q: Is the rollup maintained **synchronously** in the append transaction, or **asynchronously** off the
  outbox/NATS bus (the textbook CQRS projection)? → A: **Synchronously, in the same transaction as the
  event append.** The append path *already* refolds the incident's full timeline inside that transaction
  to refresh the denormalized `incidents.title/status/severity` read-model columns; the metrics rollup is
  computed from the rows that fold has already loaded, so it costs one extra write and **zero extra
  reads**. Asynchronous projection would introduce a read-your-writes gap on a surface where a human
  resolves an incident and immediately looks at the dashboard, and would make the projection's freshness
  depend on the outbox relay being healthy — a second failure mode for a number that is currently always
  exact. The event store stays authoritative either way (Principle IV); this choice is about *when* the
  derived row is refreshed, not about what is true.
- Q: Is the org-level answer a **single rolled-up row per organization**, or a **per-incident rollup row**
  aggregated on read? → A: **Per-incident rollup row, aggregated on read.** A single org row would need
  delta arithmetic on mutable buckets (an incident's severity and status change over its life, and its
  metrics-exclusion can flip when a `demo.marked`/`selfmon.marked` event lands), which is the error class
  that silently drifts and cannot be detected without a full recompute anyway. It would also make one row
  per organization a write-contention point that serialises appends across *every* incident in the org —
  the opposite of what a scale-hardening change should do. The per-incident row makes read cost a
  function of **incident count** (one row per real outage) instead of **event count** (one row per chat
  message), which is the ratio the issue is actually about.
- Q: Should the org-level aggregation run as SQL aggregates in Postgres, or in TypeScript over the
  projection rows? → A: **TypeScript, over the projection rows.** The aggregation arithmetic (mean +
  rounding, open/resolved counts, by-severity and by-status buckets) already exists as a tested pure
  function in `libs/org-metrics`; expressing it a second time in SQL would create two definitions of the
  same numbers that can diverge on rounding alone. The rows are narrow and one per incident. A
  concrete revisit threshold is recorded rather than left to taste: move the aggregation into SQL if any
  single organization exceeds **50,000 incidents**, at which point the read is still correct but no
  longer cheap.
- Q: What is the pagination sort key and cursor? → A: **`Incident.number` descending, with an opaque
  cursor encoding that number.** `number` is already `@@unique([tenantId, number])` (feature 031), so it
  is a *total* order within the tenant and index-backed. The current `createdAt desc` ordering is **not**
  a total order — two incidents created in the same millisecond tie, and a tie makes any cursor
  unstable — so this also closes a latent paging bug before it can be built on. The cursor is opaque
  (base64url) so clients cannot do arithmetic on it, and it carries no raw UUID (feature 024/031
  identity guardrail).
- Q: Does the listing endpoint keep returning a bare array for callers that pass no query parameters? →
  A: **No — the response shape changes to `{ items, nextCursor }` unconditionally.** A shape that
  depends on whether a query parameter was supplied is the kind of thing that is fine until the day it
  is not, and there is exactly one client (`apps/web`), deployed from the same repository at the same
  time. A default page is served when no parameters are given; it is not the whole table.
- Q: How is the projection backfilled for incidents that already exist when this ships? → A: **By the
  application's own fold, lazily, on the first metrics read — not by SQL in the migration.** The fold
  encodes resolved-status classification and metrics-exclusion rules that exist only in TypeScript;
  re-expressing them in a migration would be a second implementation of the same logic in a language
  where it cannot be unit-tested. The first metrics read after deploy therefore costs what every metrics
  read costs today, once, and every read after it is cheap. An explicit rebuild entrypoint covers repair
  and re-verification.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The org dashboard opens at the same speed after a year of activity (Priority: P1)

An engineering manager opens their organization's dashboard. The MTTR/MTTA tile and the incident counts
render with the same numbers they see today. Their organization has been running war rooms for a year:
hundreds of incidents, hundreds of thousands of timeline events across them. The dashboard's cost to
answer does not depend on how much was said in those war rooms.

**Why this priority**: This is the read path the issue names first and the one whose cost grows fastest,
because it grows with *conversation volume*, not incident volume. It is also the half that must be built
first: pagination is a bounded query on an existing table, while the metrics rollup needs a new derived
store that every subsequent read depends on.

**Independent Test**: Seed one organization with a fixed set of incidents, compute the metrics, then
append several hundred additional non-lifecycle events (chat, findings, presence) to those same
incidents and read the metrics again. The returned numbers are unchanged and the read touches no
timeline events at all.

**Acceptance Scenarios**:

1. **Given** an organization with incidents whose timelines have been folded into the projection, **When**
   the org metrics are read, **Then** the response is byte-identical to what the fold-on-read
   implementation returns for the same data.
2. **Given** the projection is complete for a tenant, **When** the org metrics are read, **Then** **no**
   timeline event row is read — the answer comes from the projection alone.
3. **Given** an incident is created and no events have been appended to it, **When** the org metrics are
   read, **Then** that incident is counted in the total (matching today's behaviour, which includes
   event-less incidents).
4. **Given** an incident's status changes from open to resolved, **When** the org metrics are read
   immediately after the append returns, **Then** the change is already reflected — there is no
   eventual-consistency window.
5. **Given** an incident carries a `demo.marked` (feature 036) or `selfmon.marked` (feature 040) event,
   **When** the org metrics are read, **Then** it is excluded from every metric, exactly as today, and
   **When** the incident listing is read, **Then** it is still present (metrics-only exclusion is
   unchanged).
6. **Given** organization A and organization B both have incidents, **When** A's metrics are read,
   **Then** none of B's incidents contribute to any number — enforced by row-level security on the
   projection table and an explicit tenant filter, the same posture as every other tenant-owned table.

---

### User Story 2 - The incident list is paged, and paging through it never skips or repeats (Priority: P1)

The same manager opens the Incidents tab. They see the most recent incidents immediately and can load
more. As they page back through history, no incident appears twice and none is silently skipped — even
though new incidents are being created while they read.

**Why this priority**: An unpaginated listing is a full-tenant read on a tab that is opened routinely,
and it is the endpoint most likely to be pointed at by future tooling. It is P1 alongside US1 because
shipping the metrics rollup alone would leave the dashboard's other read still unbounded.

**Independent Test**: Create more incidents than one page holds, walk every page using only the returned
cursor, and assert the concatenation is exactly the full set in descending order, with no duplicate and
no omission — including when new incidents are created mid-walk.

**Acceptance Scenarios**:

1. **Given** an organization with more incidents than the default page size, **When** the listing is read
   with no parameters, **Then** at most the default page of incidents is returned, newest first, together
   with a cursor for the next page.
2. **Given** a returned cursor, **When** the listing is read with it, **Then** the next page continues
   exactly where the previous one ended — no repeated and no skipped incident.
3. **Given** the last page is reached, **When** it is returned, **Then** the next-page cursor is absent,
   and a client that stops on its absence has seen every incident exactly once.
4. **Given** a paging walk is in progress, **When** new incidents are created before the walk finishes,
   **Then** the remaining pages are unaffected — the new incidents sort ahead of the walk's position and
   are simply not seen by that walk.
5. **Given** a malformed, truncated, or non-decodable cursor, **When** the listing is read with it,
   **Then** the request is rejected with a client error — it does **not** silently fall back to the first
   page (which would make a paging client loop forever).
6. **Given** a page-size parameter outside the permitted range (zero, negative, non-integer, or above the
   maximum), **When** the listing is read, **Then** the request is rejected with a client error rather
   than silently substituting a different size.
7. **Given** two organizations, **When** a cursor obtained from one is presented to the other, **Then**
   the other organization's own incidents are paged normally and nothing from the first organization is
   returned or revealed — the cursor is a position within the caller's tenant, never a reference to a
   record.

---

### User Story 3 - The projection can be thrown away and rebuilt, and proves itself equal to the fold (Priority: P1)

An operator can drop the entire metrics projection and rebuild it from the timeline, and the rebuilt
projection is identical to the incrementally maintained one. Nothing that is only in the projection is
lost, because nothing is only in the projection.

**Why this priority**: This is what makes the change compatible with Principle IV rather than a second
source of truth. It is P1 because it must be true from the first commit — a projection that cannot be
rebuilt is a migration you can never undo, and the issue names it as an explicit acceptance criterion.

**Independent Test**: Build a tenant's projection incrementally through ordinary appends, snapshot it,
delete every projection row, rebuild from the timelines, and assert the rebuilt rows equal the snapshot
field-for-field — and that the org metrics computed from each are identical.

**Acceptance Scenarios**:

1. **Given** a tenant whose projection was built incrementally, **When** every projection row for that
   tenant is deleted and rebuilt from the timelines, **Then** the rebuilt rows are field-for-field
   identical to the deleted ones.
2. **Given** a tenant with incidents that predate this feature (no projection rows at all), **When** the
   org metrics are read, **Then** the missing rows are folded from the timelines, persisted, and the
   correct metrics are returned — with no manual step and no separate deployment action.
3. **Given** a projection row that has fallen behind its incident's timeline, **When** the consistency
   check is run, **Then** it is reported by incident, and repairing it restores agreement with the fold.
4. **Given** any incident, **When** its projection row is compared against a direct fold of its timeline,
   **Then** the two agree — asserted by a test that runs the same pure function through both paths.

---

### Edge Cases

- **An incident with no events at all** still has a projection row (written when the incident is created),
  so it is counted in `totalIncidents` and reported as open — matching today's fold, which includes
  event-less incidents deliberately.
- **Concurrent appends to the same incident from two instances**: both transactions refold and write the
  projection row. The write is guarded so a fold of an *earlier* prefix can never overwrite a fold of a
  later one; the row converges to the fold of the longest timeline committed.
- **Events appended by any path other than the single append entrypoint** would leave the projection
  behind. There is exactly one writer of timeline events in the codebase today and the projection is
  maintained inside its transaction; the consistency check exists precisely so this assumption is
  verifiable rather than assumed.
- **Metrics-exclusion arriving late**: `demo.marked` / `selfmon.marked` may be appended after other
  events. Exclusion is re-derived on every refresh from the whole timeline, so an incident that becomes
  excluded stops contributing from the next append onward, and a rebuild agrees.
- **An incident deleted with its organization**: projection rows are tenant-owned and follow the same
  referential posture as every other tenant-owned table; a projection row must never outlive its
  incident.
- **A cursor pointing at a position with no remaining incidents** (e.g. the caller kept a cursor from a
  much older walk) returns an empty page with no next cursor, not an error — an exhausted position is a
  valid position.
- **The default page size is a maximum, not a guarantee**: a page may be shorter than the requested size
  and still have a next cursor only when more records exist; absence of the cursor is the sole end-of-list
  signal.
- **The first metrics read after deploy** performs the one-time backfill fold and is therefore as
  expensive as every metrics read is today. This is stated in the quickstart rather than hidden; it is
  bounded (once per incident, ever) and self-healing.

## Requirements *(mandatory)*

### Functional Requirements

**Rolled-up metrics projection (US1)**

- **FR-001**: The system MUST maintain a derived, per-incident metrics rollup — lifecycle timestamps,
  time-to-acknowledge, time-to-resolve, current status and severity, open/resolved state, and whether the
  incident is excluded from org metrics — in durable storage.
- **FR-002**: The rollup for an incident MUST be refreshed within the **same transaction** as the append
  of an event to that incident, so it commits atomically with the event and is never observable in a
  state that disagrees with the committed timeline.
- **FR-003**: The rollup MUST be created when an incident is created, so an incident with no events is
  represented.
- **FR-004**: Reading an organization's metrics MUST NOT read timeline events when the projection is
  complete for that tenant; the answer MUST be derived from the projection rows alone.
- **FR-005**: The org-level numbers produced from the projection MUST be identical to those produced by
  folding the timelines directly, for the same data — guaranteed by both paths sharing **one**
  implementation of the aggregation arithmetic, not by two implementations agreeing.
- **FR-006**: Metrics exclusion (feature 036's guided-demo incident and feature 040's self-monitoring
  incidents) MUST be derived by the same rules as today, MUST be recorded on the rollup, and MUST
  continue to apply to metrics **only** — excluded incidents remain visible in the incident listing.
- **FR-007**: Every projection row MUST be tenant-scoped and protected by database-enforced row-level
  security using the same isolation policy shape as every other tenant-owned table; all reads and writes
  MUST run inside the platform's existing tenant transaction wrapper **and** carry an explicit tenant
  filter (RLS is inert on `dev`, whose database URL is a Postgres superuser — see `specs/OPEN-WORK.md`).
- **FR-008**: A concurrent refresh MUST NOT regress the projection: a refresh computed from an earlier
  prefix of the timeline MUST NOT overwrite one computed from a later prefix.

**Rebuildability and replay-safety (US3)**

- **FR-009**: The projection MUST be fully reconstructible from the timeline alone, for one incident or
  for an entire tenant, with no additional input.
- **FR-010**: A rebuild MUST produce a projection field-for-field identical to the incrementally
  maintained one for the same timeline.
- **FR-011**: Each projection row MUST record the position in its incident's timeline that it reflects,
  so a row that has fallen behind is detectable without recomputing it.
- **FR-012**: The system MUST provide a consistency check that reports, per incident, whether the
  projection agrees with the timeline, and a repair path for rows that do not.
- **FR-013**: Incidents that have no projection row MUST be folded and persisted transparently on read,
  so no deployment step, backfill script, or operator action is required for incidents that predate this
  feature.
- **FR-014**: The projection MUST NOT be a source of truth: no value may exist only in the projection,
  and the projection MUST be safe to delete in whole or in part at any time.

**Paginated incident listing (US2)**

- **FR-015**: The incident listing MUST accept a page-size parameter and a cursor, and MUST return at
  most one page of incidents plus a cursor for the next page.
- **FR-016**: The listing MUST return incidents in a **total** order within the tenant, so that a cursor
  identifies exactly one position and paging can neither skip nor repeat a record.
- **FR-017**: The cursor MUST be opaque to clients and MUST NOT contain or reveal a raw record
  identifier.
- **FR-018**: Absence of a next-page cursor MUST be the single, unambiguous end-of-list signal.
- **FR-019**: A malformed or undecodable cursor MUST be rejected with a client error; the system MUST NOT
  fall back to the first page.
- **FR-020**: A page-size parameter outside the permitted range MUST be rejected with a client error; the
  system MUST NOT silently substitute a different size, and MUST NOT offer any way to request the whole
  table.
- **FR-021**: A cursor MUST be interpreted strictly within the calling tenant and MUST NOT be usable to
  read, enumerate, or infer another tenant's records.
- **FR-022**: Incidents created during a paging walk MUST NOT disturb the remaining pages of that walk.
- **FR-023**: The organization dashboard MUST render the first page and MUST offer the user a way to load
  subsequent pages, so that pagination never silently hides incidents that were previously visible.

### Key Entities

- **Incident Metrics Rollup** — one row per incident, derived. Holds the incident's lifecycle timestamps,
  its two durations, its current status and severity, whether it is open, whether it is excluded from org
  metrics, and the timeline position the row reflects. Tenant-owned, tenant-isolated, droppable,
  rebuildable. Contains nothing that is not a function of the incident's timeline.
- **Incident Page** — a bounded, ordered slice of a tenant's incidents plus an optional opaque cursor
  naming the position after the last item. Not persisted; produced per request.
- **List Cursor** — an opaque encoding of a position in the tenant's total incident ordering. Carries no
  raw identifier, is meaningless outside its tenant, and remains valid indefinitely because the ordering
  key is immutable.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With the projection complete, an org-metrics read touches **0** timeline event rows —
  verified by an automated test that makes the timeline table unavailable for the duration of the read
  and asserts the correct metrics are still returned.
- **SC-002**: For a fixed set of incidents, the org metrics returned are **identical** before and after
  appending 10× more non-lifecycle events to those incidents, and the read's database work is unchanged.
- **SC-003**: The projection-derived org metrics equal the fold-derived org metrics for **100%** of cases
  in a randomised/seeded comparison test covering open, acknowledged, resolved, excluded, and event-less
  incidents.
- **SC-004**: Deleting every projection row for a tenant and rebuilding produces a projection that is
  field-for-field identical to the one deleted — **0** differing fields.
- **SC-005**: A metrics read immediately following a status-change append reflects that change **100%**
  of the time (no eventual-consistency window).
- **SC-006**: Walking a tenant of N incidents page by page using only returned cursors yields exactly N
  incidents, in descending order, with **0** duplicates and **0** omissions — including a run in which
  new incidents are created between page fetches.
- **SC-007**: **0** requests can retrieve more than the maximum page size of incidents; there is no
  parameter combination that returns the full table.
- **SC-008**: **0** cross-tenant leakage: a cursor minted in one organization returns nothing belonging to
  that organization when presented to another — verified by an automated test using two organizations.
- **SC-009**: The organization dashboard displays incidents beyond the first page through its own
  controls — **0** incidents become unreachable in the UI as a result of pagination.
- **SC-010**: **0** callers of the org-metrics calculation library change behaviour: the existing pure
  unit tests in `libs/org-metrics` pass unmodified, proving the aggregation arithmetic was extracted
  rather than rewritten.

## Assumptions

- The org-metrics response shape (`OrgMetrics`) is **unchanged**. This feature changes where the numbers
  come from, not what they are; the dashboard tile is untouched.
- The incident **listing** response shape changes from a bare array to `{ items, nextCursor }`. There is
  exactly one client (`apps/web`), in the same repository, deployed together; no external consumer,
  connector, or CLI reads this endpoint (the manager connector and the MCP gateway have their own
  already-bounded read facade, and the edge bridge reads timelines, not listings).
- Incident **ordering** changes from creation-time descending to incident-number descending. These agree
  in practice — the number is allocated at creation — and the number ordering is total where the
  timestamp ordering was not.
- The single append entrypoint remains the only writer of timeline events. This is true today (verified:
  one call site) and the consistency check makes any future violation detectable rather than silent.
- Time-range filtering of metrics (a "last 7/30/90 days" selector) is **not** part of this feature. The
  projection is shaped so it can be added later as a filter over projection rows, but adding it now would
  change the numbers on a dashboard whose numbers are supposed to be unchanged by this work.

## Out of scope — named deliberately

These are real and adjacent. They are excluded so this slice stays small enough to be right, and each is
recorded so it is not mistaken for an oversight:

- **The append-side full refold.** Every append reloads and refolds that incident's entire timeline to
  refresh the read-model columns, which makes writing an incident's *n*th event O(*n*) and the whole
  incident O(*n*²). This feature deliberately does not change it: it piggybacks on the fold that already
  happens, adding no reads. Making the append side incremental means holding a resumable fold state and
  is a materially riskier change to the one transaction that must never be wrong. Recorded as the direct
  follow-up to this work.
- **Unbounded single-incident timeline reads.** The war room loads a full timeline; the manager connector
  already bounds its own window to the most recent 500 events (feature 042). Bounding the war-room read
  is a UX change (progressive history loading), not a projection change.
- **SQL-side aggregation of the projection.** Recorded with an explicit threshold (50,000 incidents in one
  organization) rather than a vague "if it gets slow".
- **Pagination of any other listing surface.** Nothing else in the product returns an unbounded
  tenant-wide collection today.
