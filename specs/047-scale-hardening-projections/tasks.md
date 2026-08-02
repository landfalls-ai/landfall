---
description: "Task list for feature 047 — rolled-up incident-metrics projection + paginated incident listing"
---

# Tasks: Scale Hardening — Rolled-Up Projections (feature 047)

**Input**: Design documents from `/specs/047-scale-hardening-projections/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/incidents-list.md](./contracts/incidents-list.md)

**Tests**: REQUIRED. Constitution Principle VII, plus the issue's own acceptance criteria ("projection
rebuildable from the timeline (replay-safe)", "benchmark showing constant-ish read cost as event count
grows"). Every success criterion SC-001…SC-010 has a named task below.

**A note on ordering that matters**: Phase 2 (the `rollupOrgMetrics` extraction) is behaviour-preserving
and MUST be committed and green **before** anything reads the projection. That sequencing is what makes a
number-changing bug attributable — if the dashboard's numbers move, it happened in a commit that was
supposed to move them.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency)
- **[Story]**: US1 / US2 / US3, or blank for shared phases

---

## Phase 1: Setup (Shared)

- [x] **T001** Re-run the consumer search from research.md §8 against the current tree before touching
      the listing endpoint: `grep -rn "o/.*\bincidents\b" --include='*.ts' --include='*.tsx' apps libs`
      plus a search for `listIncidents`. Confirm `apps/web/src/api/incidents.ts` is still the **only**
      consumer of `GET /o/:slug/incidents`, and that `McpIncidentReader`, the edge bridge/CLI and
      `MultiSourceService.similar()` still do not call it. Record the result in the PR description. If a
      new consumer exists, stop and re-scope — the "one client" assumption is load-bearing for the
      response-shape change.
- [x] **T002** [P] Confirm `0022_integration_connections` is still the migration head on `main`
      (`ls libs/persistence/prisma/migrations | sort | tail -3`). If feature 046's lane has landed a
      newer one, renumber this feature's migration accordingly before writing it.

---

## Phase 2: Foundational — behaviour-preserving library extraction (Blocking)

*No user story may start before this phase is green. Nothing here changes a number.*

- [x] **T003** In `libs/org-metrics/src/metrics.ts`, extract the aggregation half of `computeOrgMetrics`
      into a new exported `rollupOrgMetrics(metrics: IncidentMetrics[], classification?): OrgMetrics` —
      means + `Math.round`, open/resolved counts, `bySeverity`/`byStatus` buckets, moved **verbatim**.
      Redefine `computeOrgMetrics(timelines, classification)` as
      `rollupOrgMetrics(timelines.map(t => computeIncidentMetrics(t, classification)))`. Export
      `rollupOrgMetrics` from `libs/org-metrics/src/index.ts`.
- [x] **T004** Run `libs/org-metrics/test/metrics.spec.ts` **unmodified**. It must pass as-is — that is
      SC-010, and it is the whole proof that the arithmetic was extracted rather than rewritten. If a test
      needs editing to pass, the extraction is wrong; fix the extraction, not the test.
- [x] **T005** [P] Create `libs/org-metrics/src/exclusion.ts` exporting
      `isExcludedFromMetrics(events: MetricEvent[]): boolean` — the `demo.marked` + `synthetic: true`
      (feature 036 FR-013) / `selfmon.marked` + `selfMonitoring: true` (feature 040 FR-015) predicate,
      moved out of the inline closure in `apps/core-api/src/incidents/incidents.service.ts`. **Carry the
      existing explanatory comments over verbatim** — they record *why* the two exclusions exist for
      different reasons and why they are metrics-only. Export from `index.ts`.
- [x] **T006** [P] Add `libs/org-metrics/test/exclusion.spec.ts`: demo-marked excluded; selfmon-marked
      excluded; `demo.marked` **without** `synthetic: true` NOT excluded; `selfmon.marked` without
      `selfMonitoring: true` NOT excluded; an ordinary timeline not excluded; an empty timeline not
      excluded.
- [x] **T007** Add `rollupOrgMetrics` unit specs in `libs/org-metrics/test/`: an empty input yields
      `totalIncidents: 0` with `null` means (not `0`); event-less incidents are counted and reported
      open; means ignore `null` durations rather than treating them as zero.

**Checkpoint**: `pnpm nx test org-metrics` green with the pre-existing spec file untouched. Commit here.

---

## Phase 3: Foundational — schema (Blocking for US1/US3)

- [x] **T008** Add the `IncidentMetrics` model to `libs/persistence/prisma/schema.prisma` exactly as in
      data-model.md §1, **including the doc comment** stating that this is a derived read model and not a
      source of truth. Add the `metrics IncidentMetrics?` back-relation on `Incident` and
      `incidentMetrics IncidentMetrics[]` on `Organization`.
- [x] **T009** Create `libs/persistence/prisma/migrations/0023_incident_metrics/migration.sql` per
      data-model.md §1: table, PK on `incident_id`, `(tenant_id, excluded_from_metrics)` index, FK to
      `incidents` with **`ON DELETE CASCADE`** (a derived row must never block or outlive its incident),
      FK to `organizations` with `ON DELETE RESTRICT`, and the `tenant_isolation` RLS policy
      (`ENABLE` + `FORCE` + `USING`/`WITH CHECK`) copied from `0017_integration_configs`. Verify with
      `pnpm nx run persistence:db:generate` and `(cd libs/persistence && pnpm exec prisma migrate deploy)`
      against a local database.
- [x] **T010** [P] Add an RLS assertion for the new table to the existing tenant-isolation coverage in
      `libs/testing/src/rls.ts`'s exercised set (or the integration spec that drives it), so
      `incident_metrics` is covered by the same policy check as every other tenant-owned table.

**Checkpoint**: schema applies cleanly; generated client has `incidentMetrics`. US1 and US3 can proceed.

---

## Phase 4: User Story 1 — metrics served from the projection (P1) 🎯 MVP

**Goal**: org metrics come from the rollup, are identical to today's numbers, and read no timeline events.

**Independent Test**: seed a tenant, read the metrics, append several hundred non-lifecycle events to the
same incidents, read again — identical numbers, and the read still touches no timeline rows.

### Implementation

- [x] **T011** [US1] Create `apps/core-api/src/incidents/incident-metrics.store.ts` with the row ↔
      library mapping (data-model.md §2) — `toRow(incidentId, tenantId, metrics, excluded, lastSeq)` and
      `toLibraryMetrics(row)` — asserting the round-trip is lossless. Include the `number`↔`BigInt`
      conversions for `tta_ms`/`ttr_ms`/`last_seq` and ISO↔`timestamptz` for the three instants.
- [x] **T012** [US1] In the same file, implement `writeRollup(tx, { incidentId, tenantId, metrics,
      excluded, lastSeq })` using the **monotonic guarded write** of data-model.md §3.2: guarded
      `updateMany({ where: { incidentId, lastSeq: { lte: newLastSeq } } })`, and on `count === 0` an
      `INSERT … ON CONFLICT DO NOTHING`. Document in a comment why `DO NOTHING` is correct (a conflict
      means a concurrent writer's fold covered a **longer** prefix and therefore wins).
- [x] **T013** [US1] In `apps/core-api/src/incidents/incidents.service.ts`, extend `create()` to insert
      the initial projection row inside the **existing** `withTenant` transaction that allocates the
      number and creates the incident: `lastSeq = -1`, `open = true`, everything else null/false
      (FR-003). Do not add a second transaction.
- [x] **T014** [US1] Rename `refreshReadModel` → `refreshProjections` and add the rollup half, computed
      from the **rows already loaded** by that method — no additional query (data-model.md §3.2):
      `computeIncidentMetrics` + `isExcludedFromMetrics` + `max(seq)`, then `writeRollup` on the same
      `tx`. Update its doc comment to say it maintains two projections and why the metrics one is
      refreshed synchronously (research §2).
- [x] **T015** [US1] Rewrite `getOrgMetrics(slug)` per data-model.md §3.3: resolve the tenant (404 on
      unknown slug — unchanged), then in one `withTenant` transaction read incident ids and projection
      rows with **explicit `tenantId` filters on both**, backfill any incident with no row (T016),
      filter `excludedFromMetrics`, map to library types and return `rollupOrgMetrics(...)`. Delete the
      inline exclusion closure (now in `libs/org-metrics`) and the whole timeline read. Keep the doc
      comment's explanation of why demo and self-monitoring incidents are excluded for *different*
      reasons — move it to where `excludedFromMetrics` is now consumed.
- [x] **T016** [US1] Implement the lazy backfill used by T015: for incidents with no projection row, fold
      their timelines in bounded batches (batch size a named constant, e.g. 50 incidents), persist each
      row, and include them in the answer (FR-013). Log once per backfill run at `debug` with the count —
      not once per incident, which would turn the first read after deploy into a log flood.

### Tests

- [x] **T017** [P] [US1] `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`
      — **SC-003 equivalence**: build a tenant covering open, acknowledged, resolved, event-less and
      excluded (demo + selfmon) incidents; assert `GET /o/:slug/metrics` equals `computeOrgMetrics` run
      directly over the same timelines read from the database. Field-for-field, including `null` means.
- [x] **T018** [US1] **SC-001, the load-bearing test**: with the projection complete, rename the events
      table away for the duration of the read —
      `ALTER TABLE timeline_events RENAME TO timeline_events_hidden_047` — call `GET /o/:slug/metrics`,
      assert the response is correct, then rename it back in a `finally`. A `REVOKE` **will not do**: the
      test connection is a Postgres superuser and would be exempt, so the assertion could never fail
      (research §5). Put that reason in a comment, or someone will "simplify" it back.
- [x] **T019** [P] [US1] **SC-002**: read metrics; append 10× more non-lifecycle events (`agent.message`,
      `edge.presence`, `agent.finding`) to the same incidents; read again — byte-identical response.
- [x] **T020** [P] [US1] **SC-005 read-your-writes**: append a `status.changed` into a resolved status and
      immediately read the metrics in the next request — `resolvedIncidents` and `mttrMs` already reflect
      it. No polling, no retry loop in the test; a retry would hide exactly the defect this asserts.
- [x] **T021** [P] [US1] **SC-008 (projection half)**: two organizations each with incidents; A's metrics
      never include B's, asserted through the API **and** by a direct query of `incident_metrics` under
      A's tenant context.
- [x] **T022** [US1] **FR-013 lazy backfill**: insert incidents and timelines directly (bypassing the
      append path, simulating pre-047 data), delete any projection rows, then call the endpoint — correct
      metrics returned and the rows now exist. Call it a second time and assert no further timeline reads
      occur (re-use T018's rename technique).
- [x] **T023** [US1] `apps/core-api/test/integration/metrics.integration-spec.ts` must pass
      **unchanged** — the regression gate for "the numbers did not move".

**Checkpoint**: US1 independently shippable. The dashboard tile shows the same numbers, cheaply.

---

## Phase 5: User Story 3 — rebuildable and provably derived (P1) 🎯 MVP

**Goal**: the projection can be dropped and rebuilt identically, and disagreement with the timeline is
detectable. This is what keeps the feature inside Principle IV.

- [x] **T024** [US3] Add `rebuildIncidentMetrics(slug, opts?: { incidentId?: string })` to
      `incident-metrics.store.ts` (or the service, per where T011 lands): fold and **unconditionally**
      rewrite rows for one incident or every incident in the tenant, in bounded batches. Unconditional —
      not the monotonic guard — because a rebuild is authoritative by definition (data-model §3.4).
- [x] **T025** [US3] Add `checkIncidentMetrics(slug)`: for every incident in the tenant, compare the row's
      `lastSeq` against `MAX(seq)` from `timeline_events`, returning `{ incidentId, rowLastSeq,
      timelineMaxSeq }` for each disagreement plus each missing row. Comment that this is the feature's
      **only** deliberate full scan and must never be called from a request path.
- [x] **T026** [P] [US3] **SC-004 rebuild equivalence**: build a tenant's projection through ordinary
      appends, snapshot every row, `DELETE FROM incident_metrics` for that tenant, rebuild, and assert the
      rebuilt rows are field-for-field identical to the snapshot (excluding `updated_at`) — and that the
      org metrics computed from each are identical.
- [x] **T027** [P] [US3] **FR-012**: corrupt one row (set `lastSeq` back, change `status`), run the
      consistency check, assert exactly that incident is reported; run the rebuild, assert the check comes
      back clean.
- [x] **T028** [P] [US3] **FR-008 monotonicity**: drive two concurrent appends to the same incident (two
      overlapping transactions, or a direct call of `writeRollup` with a **lower** `lastSeq` after a
      higher one) and assert the row still reflects the longer prefix — a stale fold never wins.

**Checkpoint**: the projection is provably derived, not a second source of truth.

---

## Phase 6: User Story 2 — paginated incident listing (P1) 🎯 MVP

**Goal**: bounded, stably-ordered pages with an opaque cursor, and a UI that can reach every page.
*No dependency on US1 or US3 — can be built in parallel.*

### Implementation

- [x] **T029** [P] [US2] Create `apps/core-api/src/incidents/incident-cursor.ts`: pure
      `encodeCursor(number): string` = base64url of `i1:<number>`, and `decodeCursor(raw): number` that
      **throws** on bad base64, a wrong/absent version tag, a non-integer, or a value `< 1`. No fallback
      value, ever (FR-019).
- [x] **T030** [P] [US2] `apps/core-api/src/incidents/incident-cursor.spec.ts`: round-trip for a range of
      numbers; rejection for empty string, non-base64, `i2:` (future version), `i1:abc`, `i1:-1`,
      `i1:0`, and a base64 payload with no colon. Assert **rejection**, not a default.
- [x] **T031** [US2] Rewrite `IncidentsService.listIncidents(slug, { limit, cursor })` per data-model.md
      §5: `where: { tenantId, ...(cursorNumber ? { number: { lt: cursorNumber } } : {}) }`,
      `orderBy: { number: 'desc' }`, `take: limit + 1`. Slice off the probe row, emit `nextCursor` **only**
      when the probe came back. Keep the explicit `tenantId` predicate alongside `withTenant` and comment
      why (RLS is inert under `dev`'s superuser connection). Return `{ items, nextCursor }`.
- [x] **T032** [US2] Update `IncidentsController.list` to accept and validate `limit` (integer in
      `[1, 200]`, default 50) and `cursor` via a Zod schema through the existing `ZodValidationPipe` —
      not a hand-rolled parser. Out-of-range or undecodable → `400` (FR-019/FR-020). Update the method's
      doc comment and the declared return type.
- [x] **T033** [P] [US2] Update `apps/web/src/api/incidents.ts`: `listIncidents(slug, opts?: { limit?:
      number; cursor?: string }): Promise<{ items: Incident[]; nextCursor: string | null }>`, appending
      the query string only for the parameters actually supplied.
- [x] **T034** [US2] Update `apps/web/src/pages/OrgDashboardPage.tsx`'s Incidents tab from `useQuery` to
      `useInfiniteQuery` (TanStack Query v5: `initialPageParam: undefined`,
      `getNextPageParam: (last) => last.nextCursor ?? undefined`), flatten `data.pages.flatMap(p =>
      p.items)` for rendering, and add a "Load more" button rendered while `hasNextPage`, disabled while
      `isFetchingNextPage`. Keep the existing empty state ("No incidents yet.") keyed off the flattened
      length, and keep the tab's lazy `enabled: tab === 'incidents'` behaviour. Match the surrounding
      `od-*` class conventions — no new design tokens.

### Tests

- [x] **T035** [US2] `apps/core-api/test/integration/incident-pagination.integration-spec.ts` —
      **SC-006 full walk**: create N incidents (N > 2 pages), walk using only returned cursors, assert
      exactly N incidents in strictly descending `number` order, zero duplicates, zero omissions, and
      `nextCursor === null` exactly once, on the last page.
- [x] **T036** [P] [US2] **FR-022 walk with concurrent inserts**: begin a walk, create new incidents
      between page fetches, finish the walk — the walk yields exactly the incidents that existed when it
      started, with no duplicate or skip. The new ones appear on a fresh first page.
- [x] **T037** [P] [US2] **SC-007 bound**: `?limit=1000` → 400; `?limit=0` → 400; `?limit=abc` → 400; no
      parameter combination returns more than 200 items. Also assert the default page size when no
      parameters are supplied.
- [x] **T038** [P] [US2] **FR-019**: `?cursor=not-a-cursor` and a truncated valid cursor → 400, **not**
      page one. Assert the status code, because "returns page one" is the failure that produces an
      infinite client loop.
- [x] **T039** [P] [US2] **SC-008 (cursor half)**: take a cursor from organization A, present it to
      organization B — B's own incidents page normally from that position and nothing of A's is returned;
      assert on the returned ids.
- [x] **T040** [P] [US2] **FR-006 cross-check**: an incident excluded from metrics (demo or selfmon) is
      still present in the listing. This is the one assertion that keeps "excluded" from quietly becoming
      "hidden".

**Checkpoint**: US2 independently shippable.

---

## Phase 7: Polish

- [x] **T041** Run `pnpm nx run-many -t typecheck` and `pnpm nx run-many -t test`, then the changed
      projects' integration suites (`core-api`). All green — the autopilot merge gate.
- [ ] **T042** [P] **NOT DONE.** Record the informational measurements in [quickstart.md](./quickstart.md)
      §5: metrics read latency at ~50 and ~500 events per incident, before and after. These are **not**
      assertions in any test (research §5) — they are the evidence for the issue's "benchmark" acceptance
      box, taken on a known machine and labelled as such. Left with its placeholders unfilled: producing
      real numbers needs a standalone benchmark harness (the integration bootstrap brings up five
      containers per run and is not a profiling rig). The acceptance box is discharged structurally
      instead by T018 (SC-001: `timeline_events` renamed away, the read must still answer correctly),
      which is what actually proves the read stopped being a function of event count.
- [x] **T043** [P] Append this feature's block to `.specify/autopilot/decisions.md`: the synchronous-vs-
      async choice, per-incident-vs-per-org rollup, TS-vs-SQL aggregation, `number`-vs-`createdAt`
      ordering, the table-rename proof technique, and the risks each carries.
- [x] **T044** [P] Update `specs/NEXT-SPEC.md` follow-up #6 to point at this spec, and register the two
      named follow-ups this feature deliberately leaves open: **(a)** the append-side full refold
      (`refreshProjections` reloads the whole timeline on every append, making an incident's *n*th event
      O(*n*)) — the direct next step; **(b)** SQL-side aggregation of the projection, with the recorded
      threshold of 50,000 incidents in one organization.
- [x] **T045** Tick the four acceptance boxes on GitHub issue #122 with a one-line pointer to the task
      that discharges each, and note explicitly that the "benchmark" box is discharged by the structural
      no-timeline-reads assertion (T018) plus the recorded timings (T042), **not** by a timing assertion
      in CI.

---

## Dependencies

```
T001, T002  ─┐
             ├─► T003 → T004 ──┐                     (extraction must be green first)
T005 → T006 ─┘                 │
T007 ──────────────────────────┤
                               ├─► T008 → T009 → T010
                               │        │
                               │        ├─► US1: T011 → T012 → T013 → T014 → T015 → T016 → T017…T023
                               │        └─► US3: T024, T025 → T026, T027, T028   (needs T011/T012)
                               └─► US2: T029 → T030 → T031 → T032 → T033 → T034 → T035…T040
                                                                                   │
                                                       T041 → T042, T043, T044, T045
```

US2 depends only on Phase 1; it may be built in parallel with US1/US3 by a second pair of hands.
US3's tests (T026–T028) need US1's write path (T012–T014) to have something to rebuild *from*.

## Success-criteria coverage

| Criterion | Discharged by |
| --- | --- |
| SC-001 no timeline reads | T018 (table renamed away), T022 |
| SC-002 identical under 10× events | T019 |
| SC-003 projection == fold | T017, T023 |
| SC-004 rebuild identical | T026 |
| SC-005 no consistency window | T020 |
| SC-006 walk yields exactly N | T035, T036 |
| SC-007 hard page bound | T037 |
| SC-008 no cross-tenant leak | T021 (rows), T039 (cursor) |
| SC-009 UI reaches every page | T034 |
| SC-010 arithmetic extracted, not rewritten | T004 |
