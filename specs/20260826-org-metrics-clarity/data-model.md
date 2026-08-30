# Data Model: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

No new entities and no schema/migration. This feature changes how two existing types are computed
and (for one) widens it by one field. No persisted row changes shape — `IncidentMetrics`/
`OrgMetrics` are read-model return types computed on demand, not stored rows (the only persisted
table involved, `incidentMetrics`, already stores `excludedFromMetrics` per row today — confirmed in
`apps/core-api/src/incidents/incidents.service.ts:741-746` — and is untouched by this feature).

## `IncidentMetrics` (`libs/org-metrics/src/types.ts`)

Unchanged shape. `status: string | null` now populates for `incident.triggered`-only incidents
(previously stayed `null` forever for that case) — a value-only change, per FR-002/FR-003.

## `OrgMetrics` (`libs/org-metrics/src/types.ts`, and its duplicate frontend copy in
`apps/web/src/api/metrics.ts`)

**Widened by one field**, additive:

```ts
export interface OrgMetrics {
  totalIncidents: number;
  openIncidents: number;
  resolvedIncidents: number;
  mttaMs: number | null;
  mttrMs: number | null;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
  /** NEW — count of incidents excluded from the totals above (demo + self-monitoring). */
  excludedIncidentCount: number;
}
```

**Why this field, not a client-side derivation**: the frontend never receives the raw per-incident
exclusion flag (`isExcludedFromMetrics`/`excludedFromMetrics` is evaluated server-side, over
timeline data the client is never sent) — confirmed by reading `IncidentsService.getOrgMetrics`
(`apps/core-api/src/incidents/incidents.service.ts:731-778`), which computes `entries` (each
carrying `excludedFromMetrics: boolean`), filters them (`entries.filter((e) =>
!e.excludedFromMetrics)`), and only returns the filtered `rollupOrgMetrics(included)` — the excluded
count is available and already computed at that exact point but currently discarded. FR-001's
"whenever the org has at least one such incident" condition needs this number (or a boolean derived
from it) to decide whether to render the note at all (Edge Case: omit when zero).

**Population**:
- `rollupOrgMetrics` (`libs/org-metrics/src/metrics.ts:117-137`) gains a second, optional parameter
  `excludedIncidentCount = 0` and includes it verbatim in its returned object — additive, default
  preserves the exact current behavior/signature for `computeOrgMetrics`'s own internal call site
  (line 144) and any other existing caller that doesn't pass it.
- `IncidentsService.getOrgMetrics` passes `entries.filter((e) => e.excludedFromMetrics).length` as
  that second argument (one new line, at the point `entries` already exists, before the existing
  `.filter`+`rollupOrgMetrics` call on line 776-777).

## UI-only: disclosure note (no new type)

Rendered directly from `metrics.excludedIncidentCount > 0` in `OrgDashboardPage.tsx` — no new
frontend state, no new query. Uses the existing `od-muted` class (see research.md R3).
