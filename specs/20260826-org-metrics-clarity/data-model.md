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
- **Breaking existing exact-shape assertions (FR-007, must fix as part of this feature, not left
  red)**: `libs/org-metrics/test/rollup.spec.ts:22-32`'s `toEqual({...})` needs
  `excludedIncidentCount` added to its expected object; `apps/core-api/test/integration/
  incident-metrics-projection.integration-spec.ts:143`'s `expect(projected).toEqual(expected)`
  needs its locally-computed `expected` value (built via `computeOrgMetrics`) to pass the same
  excluded count the seeded fixture produces (2, from the demo + selfmon rows seeded at lines
  104-110) — either by passing it explicitly to `computeOrgMetrics`/`rollupOrgMetrics` in the test,
  or by asserting the new field separately and comparing the rest via a destructured subset.

## `computeIncidentMetrics` status fold (`libs/org-metrics/src/metrics.ts`)

Add `status ??= 'open'` handling for `incident.triggered`, guarded so it only fills `status` when
nothing has already set it (mirrors `incident-events.ts:251`'s `state.status ?? 'open'`, not
`incident.opened`'s own unconditional assignment two lines above it in the same function — see
research.md R1).

## Rollout: re-deriving already-persisted rows (FR-006)

Not a schema change. `getOrgMetrics` reads the persisted `incident_metrics` table (research.md R5),
so the code fix alone does not correct rows that already exist. The rollout of this feature MUST
include one manual invocation of the existing `IncidentsService.rebuildIncidentMetrics(slug)` per
affected tenant (or every tenant) — see quickstart.md for the documented step. No new table, column,
or migration.

## UI-only: `ExclusionNote` component (no new backend type)

A new, small, pure, exported component (`ExclusionNote`, exact file location confirmed at task
time — see plan.md's Project Structure) taking `excludedIncidentCount: number` as a prop and
rendering nothing when it is `0`. Rendered from `OrgDashboardPage.tsx`'s already-fetched `metrics` —
no new frontend state, no new query. Uses the existing `od-muted` class (see research.md R3).
Extracted specifically so it is unit-testable without a full-page render (research.md R3).
