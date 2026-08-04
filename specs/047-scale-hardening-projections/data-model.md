# Data Model: Scale Hardening — Rolled-Up Projections (feature 047)

## 1. New table — `incident_metrics`

One row per incident. **Derived**: every column is a pure function of that incident's timeline plus its
creation. Safe to `DELETE` in whole or in part at any time; rebuilt by folding the timeline (FR-009/
FR-014). Tenant-owned, RLS-protected with the identical `tenant_isolation` policy used by `incidents`
(`0001_init`), `slo_definitions` (`0011`) and `integration_configs` (`0017`).

### Prisma model (`libs/persistence/prisma/schema.prisma`)

```prisma
/// DERIVED read model (feature 047, GitHub issue #122). One row per incident,
/// holding the rolled-up result of folding that incident's timeline through
/// `computeIncidentMetrics` (@landfall/org-metrics). This is NOT a source of
/// truth: the timeline is (Principle IV). Nothing is stored here that cannot be
/// recomputed from `timeline_events`, and the whole table may be dropped and
/// rebuilt at any time.
///
/// Maintained INSIDE the same transaction as the timeline append that changes
/// it (see IncidentsService.appendInternal), so it never disagrees with a
/// committed timeline and there is no eventual-consistency window on the org
/// dashboard. `lastSeq` records which prefix of the timeline the row reflects,
/// which is what makes staleness detectable without recomputing (FR-011).
model IncidentMetrics {
  /// PK *and* FK: exactly one row per incident.
  incidentId String @id @map("incident_id") @db.Uuid
  tenantId   String @map("tenant_id") @db.Uuid

  /// Highest timeline `seq` folded into this row. -1 for an incident with no
  /// events (created, nothing appended). Monotonic: a refresh computed from an
  /// earlier prefix must never overwrite one computed from a later prefix
  /// (FR-008).
  lastSeq BigInt @map("last_seq")

  /// Lifecycle instants, as derived by computeIncidentMetrics. NULL means "not
  /// yet / not derivable", never "zero".
  openedAt       DateTime? @map("opened_at") @db.Timestamptz(6)
  acknowledgedAt DateTime? @map("acknowledged_at") @db.Timestamptz(6)
  resolvedAt     DateTime? @map("resolved_at") @db.Timestamptz(6)

  /// Durations in milliseconds. BigInt, not Int: a 32-bit millisecond counter
  /// overflows at ~24.8 days and incidents outlive that.
  ttaMs BigInt? @map("tta_ms")
  ttrMs BigInt? @map("ttr_ms")

  /// Raw, UNNORMALIZED status/severity strings exactly as they appear on the
  /// timeline — the org-metrics library deliberately never normalizes them
  /// (019b owner directive); it only classifies "is this resolved-like?".
  status   String?
  severity String?

  /// True until a resolved-like status is reached (the library's `open`).
  open Boolean

  /// Feature 036 (`demo.marked` + synthetic) or feature 040 (`selfmon.marked` +
  /// selfMonitoring). Excluded from every ORG METRIC, and from metrics ONLY —
  /// these incidents stay in the incident listing and in postmortems.
  excludedFromMetrics Boolean @default(false) @map("excluded_from_metrics")

  updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)

  incident     Incident     @relation(fields: [incidentId], references: [id], onDelete: Cascade)
  organization Organization @relation(fields: [tenantId], references: [id])

  @@index([tenantId, excludedFromMetrics])
  @@map("incident_metrics")
}
```

`Incident` gains `metrics IncidentMetrics?`; `Organization` gains `incidentMetrics IncidentMetrics[]`.

`onDelete: Cascade` on the incident relation is deliberate and is the one place this table differs from
the `Restrict` posture of the authoritative tenant tables: a derived row must never be the reason an
incident cannot be removed, and it must never outlive the incident it describes.

### Migration — `libs/persistence/prisma/migrations/0023_incident_metrics/migration.sql`

```sql
-- Feature 047 (GitHub issue #122): derived per-incident metrics rollup, so the
-- org dashboard's numbers stop being a fold over every timeline event in the
-- tenant. DERIVED: droppable and rebuildable from `timeline_events` at any
-- time; the event store remains authoritative (Principle IV).
--
-- Created EMPTY. Existing incidents are backfilled by the application's own
-- fold on first read (spec FR-013 / research.md §6) rather than by SQL here,
-- because the fold rules (resolved-status classification, the acknowledgement
-- rule, metrics exclusion) exist only in tested TypeScript and re-expressing
-- them in SQL would be a second, untestable implementation of the same logic.

CREATE TABLE "incident_metrics" (
    "incident_id"            UUID NOT NULL,
    "tenant_id"              UUID NOT NULL,
    "last_seq"               BIGINT NOT NULL,
    "opened_at"              TIMESTAMPTZ(6),
    "acknowledged_at"        TIMESTAMPTZ(6),
    "resolved_at"            TIMESTAMPTZ(6),
    "tta_ms"                 BIGINT,
    "ttr_ms"                 BIGINT,
    "status"                 TEXT,
    "severity"               TEXT,
    "open"                   BOOLEAN NOT NULL,
    "excluded_from_metrics"  BOOLEAN NOT NULL DEFAULT false,
    "updated_at"             TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "incident_metrics_pkey" PRIMARY KEY ("incident_id")
);

-- The org read is "every non-excluded row for this tenant": one index serves it.
CREATE INDEX "incident_metrics_tenant_id_excluded_from_metrics_idx"
  ON "incident_metrics"("tenant_id", "excluded_from_metrics");

ALTER TABLE "incident_metrics" ADD CONSTRAINT "incident_metrics_incident_id_fkey"
  FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "incident_metrics" ADD CONSTRAINT "incident_metrics_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security: identical shape to every other tenant-owned table.
ALTER TABLE "incident_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incident_metrics" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "incident_metrics"
  USING ("tenant_id" = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true)::uuid);
```

---

## 2. Field mapping — `IncidentMetrics` (library) ↔ row

`libs/org-metrics`'s `computeIncidentMetrics(timeline)` already returns every value the row holds except
`excludedFromMetrics` and `lastSeq`. The mapping is total and mechanical:

| Library field | Column | Conversion |
| --- | --- | --- |
| `openedAt` / `acknowledgedAt` / `resolvedAt` | `opened_at` / `acknowledged_at` / `resolved_at` | ISO string ↔ `timestamptz`; `null` stays `NULL` |
| `timeToAcknowledgeMs` | `tta_ms` | `number` ↔ `BigInt` |
| `timeToResolveMs` | `ttr_ms` | `number` ↔ `BigInt` |
| `status` / `severity` | `status` / `severity` | verbatim, never normalized |
| `open` | `open` | direct |
| `incidentId` | `incident_id` | direct |
| *(new)* `isExcludedFromMetrics(events)` | `excluded_from_metrics` | pure predicate moved out of `incidents.service.ts` into the library (see §4) |
| *(new)* `max(seq)` of the folded prefix, `-1` if none | `last_seq` | `BigInt` |

Round-tripping a row back into the library type must be **lossless** — that is what makes the
projection-derived org metrics identical to the fold-derived ones (FR-005), since both then feed the same
`rollupOrgMetrics`.

**Name collision to expect**: the Prisma model and the `@landfall/org-metrics` interface are both called
`IncidentMetrics`. In `apps/core-api` code that touches both, alias the Prisma one on import
(`import type { IncidentMetrics as IncidentMetricsRow } from '@prisma/client'`). Renaming either is
worse: the library type is public API with existing callers, and the Prisma model name should match the
table.

---

## 3. Write order

### 3.1 On incident creation (`IncidentsService.create`)

Inside the existing `withTenant` transaction that allocates the per-org number and inserts the incident,
also insert the initial projection row:

```
lastSeq = -1, openedAt = null, acknowledgedAt = null, resolvedAt = null,
ttaMs = null, ttrMs = null, status = null, severity = null,
open = true, excludedFromMetrics = false
```

This is the fold of an empty timeline, and it is what keeps event-less incidents counted in
`totalIncidents` exactly as the current fold-on-read counts them (FR-003).

### 3.2 On append (`IncidentsService.appendInternal` → `refreshProjections`)

`refreshReadModel` is renamed to `refreshProjections` and gains a second half. It already loads the full
timeline for this incident and folds it with `projectState`; the metrics rollup is computed from the
**same** loaded rows — no additional read:

1. `rows = loadTimeline(tx, incidentId)`  *(unchanged)*
2. `projectState(rows)` → update `incidents.title/status/severity`  *(unchanged)*
3. `computeIncidentMetrics({ incidentId, events: rows.map(toMetricEvent) })`
4. `excludedFromMetrics = isExcludedFromMetrics(rows)`
5. `newLastSeq = max(rows.seq)` (`-1` when empty)
6. Write the row **monotonically** (FR-008):
   ```
   affected = UPDATE incident_metrics
                SET <fields>, last_seq = :newLastSeq
              WHERE incident_id = :id AND last_seq <= :newLastSeq
   if affected = 0:
       INSERT … ON CONFLICT (incident_id) DO NOTHING
   ```
   The guarded `UPDATE` is what prevents a transaction that folded an earlier prefix from overwriting one
   that folded a later prefix under concurrent appends. The `INSERT … DO NOTHING` fallback covers the
   pre-existing-incident case (no row yet); doing nothing on conflict is correct, because a conflict here
   means a concurrent writer already wrote a row whose `last_seq` was **greater** than ours — its fold
   wins.

All of it runs in the transaction that inserts the timeline event, so the row commits atomically with the
event (FR-002).

### 3.3 On read (`IncidentsService.getOrgMetrics`)

```
1. tenantId = resolveTenantId(slug)                      -- 404 on unknown slug
2. withTenant(tenantId):
     incidentIds = SELECT id FROM incidents WHERE tenant_id = :t      -- indexed
     rows        = SELECT * FROM incident_metrics WHERE tenant_id = :t -- indexed
3. missing = incidentIds \ rows.incidentId
   if missing is non-empty:                              -- one-time backfill only
       for each missing id (batched): fold its timeline, write the row, add to rows
4. return rollupOrgMetrics(rows.filter(!excludedFromMetrics).map(toLibraryType))
```

Step 3 is the **only** path on which a metrics read touches `timeline_events`, and it can only run for an
incident that has never been folded — i.e. once per incident, ever (FR-013). Once the set difference is
empty the read touches two indexed tables and nothing else, which is what SC-001 asserts by making
`timeline_events` unavailable for the duration of the call.

### 3.4 Rebuild and consistency check (US3)

- `rebuildIncidentMetrics(slug, { incidentId? })` — fold and rewrite rows for one incident or for every
  incident in the tenant, in bounded batches. Unconditional write (not the monotonic guard), because a
  rebuild is authoritative by definition.
- `checkIncidentMetrics(slug)` — for each incident, compare the row's `last_seq` against
  `MAX(seq)` from `timeline_events`, and report `{ incidentId, rowLastSeq, timelineMaxSeq }` for every
  disagreement plus every missing row. This is the **only** deliberate full scan in the feature; it is an
  operator/test entrypoint, never on a request path.

---

## 4. Library changes — `libs/org-metrics` (pure, no Prisma)

Three additions, no behaviour change:

1. **`rollupOrgMetrics(metrics: IncidentMetrics[]): OrgMetrics`** — the aggregation half of today's
   `computeOrgMetrics`, extracted verbatim (means + rounding, open/resolved counts, by-severity and
   by-status buckets).
2. **`computeOrgMetrics(timelines)` redefined** as
   `rollupOrgMetrics(timelines.map(t => computeIncidentMetrics(t, classification)))` — the same function
   it is today, now expressed as the composition. Its existing unit tests must pass **unmodified**
   (SC-010).
3. **`isExcludedFromMetrics(events: MetricEvent[]): boolean`** — the `demo.marked` + `synthetic` /
   `selfmon.marked` + `selfMonitoring` predicate, moved out of `apps/core-api/src/incidents/
   incidents.service.ts` (where it is an inline closure) into the library, with its explanatory comments
   intact and its own unit tests. Moving it is what lets the same rule be applied at fold time and at
   rebuild time from one definition.

`libs/org-metrics` stays free of Prisma and NestJS; the row ↔ type mapping lives beside the service that
owns the table.

---

## 5. Pagination — query shape

No schema change. The existing `@@unique([tenantId, number])` on `incidents` (migration `0010`) is the
index that serves it.

```sql
SELECT id, created_at, number, title, status, severity
  FROM incidents
 WHERE tenant_id = :t
   AND (:cursorNumber IS NULL OR number < :cursorNumber)
 ORDER BY number DESC
 LIMIT :limit + 1;      -- the +1 row is the "is there a next page?" probe, then discarded
```

- `nextCursor` is emitted **only** when the probe row came back, so its absence is an exact end-of-list
  signal (FR-018) rather than a heuristic.
- The explicit `tenant_id` predicate is not redundant with RLS: `dev`'s `DATABASE_URL` is a Postgres
  superuser and superusers are exempt from RLS, so on the environment this is verified against the
  explicit filter is the only isolation there is (`specs/OPEN-WORK.md`; same reasoning recorded in
  feature 042's `incident-reader.ts`).

### Cursor encoding

`base64url("i1:" + number)` — a version tag plus the ordering key.

| Property | Reason |
| --- | --- |
| Opaque | A client that can see it is a number will do arithmetic on it. |
| Versioned (`i1:`) | The encoding can change without breaking clients. |
| No UUID | Feature 024/031 guardrail: raw identifiers are never exposed. |
| Positional, not referential | Meaningless outside the caller's tenant; presenting a foreign cursor pages the caller's own incidents from that numeric position and reveals nothing (FR-021). |
| Indefinitely valid | `number` is immutable and never reused, so a cursor never dangles. |

Decoding failure (bad base64, wrong version tag, non-integer, negative) → `400`, never a silent fall back
to page one (FR-019). `limit` must be an integer in `[1, 200]`, default `50`; anything else → `400`
(FR-020). There is no "give me everything" value.
