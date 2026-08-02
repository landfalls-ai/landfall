# Implementation Plan: Scale Hardening — Rolled-Up Projections (feature 047)

**Branch**: spec authored on `autopilot/slot-1` (implementation branch to be cut from it) | **Date**: 2026-08-02 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/047-scale-hardening-projections/spec.md` (GitHub issue #122)

## Summary

Two read paths on the org dashboard cost O(**all events in the tenant**) today. Make both bounded,
without changing a single number the user sees.

1. **Org metrics** move from a fold-on-read over every incident's full timeline to a **derived,
   per-incident rollup** (`incident_metrics`, migration `0023`) refreshed **inside the same transaction as
   the event append** — piggybacking on the fold that transaction already performs, so it adds one write
   and zero reads. The org answer becomes an aggregation over one narrow row per incident. Read cost stops
   being a function of how much was said in the war rooms.
2. **Incident listing** becomes keyset-paginated on `Incident.number` (already
   `@@unique([tenantId, number])`, therefore a total order) with an opaque `?limit`/`?cursor` and a
   `{ items, nextCursor }` envelope; the web dashboard gains "Load more" so nothing becomes unreachable.

The event store stays authoritative (Principle IV): the projection holds nothing that is not a function of
the timeline, is droppable at any point, self-heals for incidents that predate it, and carries a
`last_seq` so a row that has fallen behind is detectable without recomputing it. The aggregation
arithmetic is **extracted, not rewritten** — `computeOrgMetrics` is redefined as
`rollupOrgMetrics ∘ map(computeIncidentMetrics)`, so the projection path and the fold path cannot
disagree, and the existing `libs/org-metrics` unit tests pass unmodified as the proof.

Deliberately **out of scope** (spec §"Out of scope"): the append-side O(n) refold, unbounded single-
incident timeline reads, SQL-side aggregation, metrics time-range filtering, and pagination of any other
surface.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: **No new package.** NestJS 11 (`IncidentsModule`, existing controllers/guards);
existing `libs/persistence` (`PrismaService`, `withTenant` RLS wrapper, Prisma 6 native cursor paging);
existing pure `libs/org-metrics` (`computeIncidentMetrics` / `computeOrgMetrics`); existing
`@tanstack/react-query` v5 in `apps/web` (`useInfiniteQuery`).
**Storage**: PostgreSQL — one NEW **derived** tenant-scoped RLS table `incident_metrics` (migration
`0023_incident_metrics`), created empty; backfilled by the application's own fold on first read, not by
SQL in the migration (research §6). No change to `incidents` or `timeline_events`.
**Testing**: Jest unit specs for the pure pieces (`rollupOrgMetrics` extraction equivalence,
`isExcludedFromMetrics`, cursor encode/decode round-trip and rejection cases, row ↔ library-type mapping).
Testcontainers integration specs booting Postgres (precedent: `apps/core-api/test/integration/
metrics.integration-spec.ts`, which must pass **unchanged**) covering: projection-vs-fold equality,
metrics-with-`timeline_events`-renamed-away, read-your-writes after a status change, lazy backfill of
pre-existing incidents, rebuild equivalence, cross-tenant isolation, and a full cursor walk with
concurrent inserts.
**Target Platform**: Linux containers (AWS `dev`/`prod` via 035, Fly.io, K8s), multi-instance — the
projection must be correct with concurrent appends from several instances (monotonic guarded write).
**Project Type**: Web application — NestJS backend + React SPA in one monorepo. Web work is limited to
the Incidents tab's paging control.
**Performance Goals**: org-metrics read touches **0** timeline rows once the projection is complete
(SC-001); listing returns at most 200 rows for any request (SC-007). No wall-clock SLA is asserted — the
gating claims are structural, because a timing assertion on shared CI runners proves nothing (research
§5).
**Constraints**: 0 change to the `OrgMetrics` response body; 0 change to the `IncidentView` item shape;
0 modifications to the existing `libs/org-metrics` unit tests (SC-010); 0 cross-tenant reads of
projection rows or via a cursor (SC-008); 0 eventual-consistency window (SC-005); the projection must
remain droppable (FR-014).
**Scale/Scope**: one projection row per incident — tens to thousands per tenant, growing with real
outages rather than with conversation volume. Revisit threshold for SQL-side aggregation recorded at
50,000 incidents in one organization.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — still passing.*

- **I. Buy/Adopt Over Build — Core-Only**: **PASS.** research.md §1 records the full evaluation. Nothing
  infra-shaped is hand-rolled: persistence is Prisma + Postgres, tenant isolation is the existing
  `withTenant` RLS wrapper, pagination is **Prisma's native cursor support**, aggregation is the existing
  `libs/org-metrics` pure functions, and the async-projection machinery that already exists
  (`@nestjs/cqrs`, `libs/events/ProjectionBase`, the outbox) was evaluated and consciously not used, with
  reasons (§2). **Rejected with reasons**: a dedicated event-store product with built-in projections
  (would replace Landfall's differentiated, RLS-isolated event backbone to obtain one derived table); a
  Postgres materialized view or trigger (re-expresses tested TypeScript domain rules in SQL, and
  `REFRESH` is the full recompute this feature exists to remove); a pagination-envelope library
  (`nestjs-paginate` and similar — brings a filter/sort DSL the endpoint does not want, to replace two
  query parameters). The only thing built is the fold into a derived table, which is application domain
  logic — precisely what Principle I says to build.
- **II. Security & Multi-Tenant Isolation First**: **PASS.** `incident_metrics` carries `tenant_id` with
  the identical `tenant_isolation` policy, `ENABLE` + `FORCE ROW LEVEL SECURITY`, and every access runs
  inside `withTenant` **and** carries an explicit `tenant_id` predicate — not belt-and-braces, because
  `dev`'s `DATABASE_URL` is a Postgres superuser and superusers are exempt from RLS, so on the only
  environment this is verified against the explicit filter is the whole isolation story
  (`specs/OPEN-WORK.md`; same reasoning as feature 042's reader). Guards on both endpoints are unchanged
  (`SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('member', …)`). The cursor is **positional,
  not referential**: it encodes an ordering position, carries no UUID (the feature 024/031 guardrail that
  raw identifiers are never exposed), and is meaningless outside the caller's tenant — asserted by a
  two-organization test rather than argued. Invalid input **fails closed**: a bad cursor or an
  out-of-range page size is a 400, never a silent fallback to page one.
- **III. Built for Scale & Statelessness From Day One**: **PASS — this is the principle the feature
  exists to serve.** It removes two unbounded tenant-wide reads. No in-process state is introduced: the
  rollup is in Postgres, so every instance reads the same thing and a restart loses nothing (contrast the
  per-process `Map` defects fixed by 041 and PR #117). Concurrent appends from several instances converge
  through a monotonic guarded write keyed on the primary key, and the design explicitly **rejected** a
  single per-organization counter row precisely because it would serialise appends across the whole
  tenant (research §3).
- **IV. Event-Sourced Truth & Immutable Auditability**: **PASS — and this is the principle most at risk,
  so it is pinned by tests rather than by intent.** The timeline remains the sole source of truth; the
  projection is derived, holds nothing that is not a function of the timeline, and is safe to drop
  (FR-014). Three mechanisms enforce it: (a) `last_seq` on every row makes staleness detectable without
  recomputation; (b) a rebuild entrypoint plus a **rebuild-equivalence test** (drop everything, rebuild,
  assert field-for-field identity, SC-004); (c) a consistency check that compares every row against
  `MAX(seq)` and reports disagreements. Refresh happens **inside the append transaction**, so the
  projection can never be observed disagreeing with a committed timeline. No new event type, no change to
  the append contract, no audit-log change.
- **V. Human-in-the-Loop for State-Changing Actions**: **PASS — untouched.** This feature reads and
  aggregates; it proposes nothing, approves nothing, and executes nothing. Every approval gate, dry-run
  adapter and default-OFF egress posture is unchanged. No agent surface, no widget, no prompt.
- **VI. Monorepo & Framework Discipline (NestJS)**: **PASS.** Pure aggregation and exclusion rules stay in
  `libs/org-metrics` (no Prisma, no NestJS); the projection maintenance, the row mapping and the rebuild
  live in `apps/core-api/src/incidents/` beside the service that owns the table — the same shape features
  025 and 041 established. Query-parameter validation uses the existing `ZodValidationPipe` rather than a
  bespoke parser (note: this replaces the controller's hand-rolled `parseThroughSeq`-style parsing for
  the new parameters). Cursor encoding is a small pure module with its own tests, not an inline
  expression in a controller.
- **VII. Spec-Driven, Test-Backed Delivery**: **PASS.** Full artifact set before code (spec, plan,
  research, data-model, contract, quickstart, checklist, tasks). Every success criterion SC-001…SC-010 has
  a named task. Two of them are adversarial rather than confirmatory: SC-001 renames `timeline_events`
  away and requires the metrics read to still answer correctly (a test that *can* fail if someone
  reintroduces a timeline read — unlike a `REVOKE`, which a superuser connection would ignore, research
  §5); SC-006 walks every page while inserting new incidents concurrently.

**Result: PASS — no deviation to justify, no Complexity Tracking entry required.**

## Project Structure

### Documentation (this feature)

```
specs/047-scale-hardening-projections/
├── spec.md
├── plan.md                   # this file
├── research.md               # buy-vs-build evidence (Principle I) + rejected designs
├── data-model.md             # table, migration, field mapping, write order, cursor encoding
├── contracts/
│   └── incidents-list.md     # the one REST change; metrics explicitly unchanged
├── quickstart.md
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source (repository)

```
libs/org-metrics/src/
├── metrics.ts                  # + rollupOrgMetrics(); computeOrgMetrics redefined as the composition
├── exclusion.ts                # NEW  isExcludedFromMetrics() moved out of incidents.service.ts
├── types.ts                    # (unchanged shapes)
└── metrics.spec.ts             # MUST pass unmodified (SC-010); new specs added alongside

libs/persistence/prisma/
├── schema.prisma               # + model IncidentMetrics; back-relations on Incident + Organization
└── migrations/0023_incident_metrics/migration.sql   # NEW

apps/core-api/src/incidents/
├── incidents.service.ts        # create() seeds the row; refreshReadModel → refreshProjections;
│                               # getOrgMetrics reads the projection; listIncidents paginates
├── incidents.controller.ts     # + ?limit/?cursor validation; { items, nextCursor } envelope
├── incident-metrics.store.ts   # NEW  row ↔ library mapping, monotonic write, rebuild, consistency check
├── incident-cursor.ts          # NEW  opaque cursor encode/decode (pure)
└── incident-cursor.spec.ts     # NEW

apps/core-api/test/integration/
├── metrics.integration-spec.ts             # MUST pass unchanged (the "same numbers" regression gate)
├── incident-metrics-projection.integration-spec.ts   # NEW  SC-001…SC-005, SC-008
└── incident-pagination.integration-spec.ts           # NEW  SC-006…SC-008

apps/web/src/
├── api/incidents.ts            # listIncidents(slug, {limit?, cursor?}) → { items, nextCursor }
└── pages/OrgDashboardPage.tsx  # useInfiniteQuery + "Load more" (FR-023 / SC-009)
```

**Structure Decision**: unchanged monorepo layout. Pure domain rules in `libs/`, the store and its
mapping beside the module that owns the table in `apps/core-api/` — the shape features 025 and 041
established.

## Phased delivery

| Phase | Content | Ships? |
| --- | --- | --- |
| Setup + Foundational | `rollupOrgMetrics` extraction + `isExcludedFromMetrics` move (behaviour-preserving); Prisma model + migration `0023` | with US1 |
| **US1 (P1)** | Projection maintained on create + append; `getOrgMetrics` reads the projection; lazy backfill; the renamed-table proof | **MVP** |
| **US3 (P1)** | Rebuild entrypoint, consistency check, rebuild-equivalence test | **MVP** |
| **US2 (P1)** | Cursor module, paginated listing + envelope, web `useInfiniteQuery` + Load more | **MVP** |
| Polish | Quickstart measurements, decisions log, follow-up registration (append-side refold) | last |

All three stories are P1: US1 without US3 is a projection nobody can prove is derived (Principle IV
unmet), and US1 without US2 leaves the dashboard's other read unbounded, which is half the issue. They
remain independently *testable* per the spec's Independent Test sections, and US2 has no code dependency
on US1 — it can be built in parallel by a second pair of hands.

## Risks & mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| The projection silently drifts from the timeline | Wrong numbers on the dashboard, undetected — the exact failure mode of derived state | `last_seq` per row; a consistency check that compares it to `MAX(seq)`; a rebuild-equivalence test in CI; and one single writer of timeline events in the whole codebase (verified: one call site), inside whose transaction the refresh runs |
| Extracting `rollupOrgMetrics` changes a number by accident | A dashboard regression disguised as a refactor | The existing `libs/org-metrics` unit specs must pass **unmodified** (SC-010), and `metrics.integration-spec.ts` must pass unchanged; the extraction is done as its own commit before anything reads the projection |
| Migration `0023` collides with concurrent lane 046 | Migration fails to apply | `0022_integration_connections` is main's head; renumber before merge if 046 lands another — the collision feature 041 already hit and recorded |
| First metrics read after deploy performs the whole backfill | One slow request per tenant | Bounded (once per incident, ever), batched, and documented in the quickstart rather than hidden. It is exactly today's cost, once |
| The listing shape change breaks a consumer nobody remembered | 500s on a surface that was working | Consumers enumerated by search in research §8 and re-listed in the contract; a task re-runs that search at implementation time rather than trusting this document |
| Ordering change (`createdAt desc` → `number desc`) reorders someone's list | A user notices incidents moved | The two agree in practice (the number is allocated at creation); `number` is the total order a cursor requires, and the tie under `createdAt` was already nondeterministic |
| `useInfiniteQuery` migration leaves incidents unreachable in the UI | Pagination silently hides data — a user-visible regression shipped as an optimisation | FR-023 makes the UI change part of the feature, not a follow-up, and SC-009 gates it |
| The "no timeline reads" proof is written as a timing assertion | A flaky test that gets disabled, taking the guarantee with it | The gating assertion is structural (rename the table away); timings are recorded in the quickstart as informational only (research §5) |
