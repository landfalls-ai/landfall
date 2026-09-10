# Data Model: Org Dashboard Metrics — Explain the Filter, Stop Undercounting Trigger-Originated Incidents

No new entities and no schema/migration. This feature changes how two existing types are computed
and (for one) widens it by one field. No persisted row changes shape — `IncidentMetrics`/
`OrgMetrics` are read-model return types computed on demand, not stored rows (the only persisted
table involved, `incidentMetrics`, already stores `excludedFromMetrics` per row today — confirmed
in `apps/core-api/src/incidents/incident-metrics.store.ts`'s `toRowData` and in
`incidents.service.ts`'s `getOrgMetrics` — and is untouched in shape by this feature).

## `IncidentMetrics` (`libs/org-metrics/src/types.ts`)

Unchanged shape. `status: string | null` now populates for `incident.triggered`-only incidents
(previously stayed `null` forever for that case) — a value-only change, per FR-002/FR-003. The
`open` field is unaffected by this feature (it already independently excludes `'archived'` as of
feature `20260904-090804` — see research.md R6 — before this feature's fold branch is even added).

## `OrgMetrics` (`libs/org-metrics/src/types.ts`, and its duplicate frontend copy in
`apps/web/src/api/metrics.ts`)

Confirmed current shape (both copies, byte-identical today):

```ts
export interface OrgMetrics {
  totalIncidents: number;
  openIncidents: number;
  resolvedIncidents: number;
  mttaMs: number | null;
  mttrMs: number | null;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
}
```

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
exclusion flag — `isExcludedFromMetrics`/`excludedFromMetrics` is evaluated server-side, over
per-incident data the client is never sent. Confirmed by reading `IncidentsService.getOrgMetrics`
(`apps/core-api/src/incidents/incidents.service.ts`), which builds `entries` (each carrying
`excludedFromMetrics: boolean`, sourced from the persisted `incidentMetrics` row or, for
not-yet-projected incidents, from the lazy-backfill path that calls `isExcludedFromMetrics` itself),
filters them (`entries.filter((e) => !e.excludedFromMetrics)`), and returns only
`rollupOrgMetrics(included)` on the filtered set — the excluded count is available and already
computed at that exact point but currently discarded. FR-001's "whenever the org has at least one
such incident" condition needs this number (or a boolean derived from it) to decide whether to
render the note at all (Edge Case: omit when zero).

**Population**:
- `rollupOrgMetrics` (`libs/org-metrics/src/metrics.ts`, previously a single-argument function
  taking `metrics: IncidentMetrics[]`, confirmed by direct read of the prior signature) gains a
  second, **REQUIRED** parameter `excludedIncidentCount: number` and includes it verbatim in its
  returned object. Required, not defaulted (senior design review S3): `rollupOrgMetrics`'s `metrics`
  argument is always the caller's already-excluded-filtered subset, so the function itself has no
  way to independently verify or derive the true excluded count — a silent `= 0` default would let
  a caller that forgets to pass the real number fail quietly (rendering "0 excluded" for an org that
  actually has some) instead of failing to compile. There are exactly two callers in this repo
  (confirmed: no other caller of `rollupOrgMetrics` exists in `apps/`/`libs/` today) —
  `computeOrgMetrics` and `IncidentsService.getOrgMetrics` — both internal to this codebase, so
  there is no external/backward-compat surface a required parameter could break.
  `computeOrgMetrics` (the timeline-folding entry point, distinct from `rollupOrgMetrics`) keeps its
  OWN separate `excludedIncidentCount = 0` default on its own signature — this is a deliberate,
  narrower default that only applies at that one call site, not a relaxation of `rollupOrgMetrics`'s
  required param: `computeOrgMetrics`'s contract is "fold these timelines," and neither of its
  existing callers (both test suites, confirmed via repo-wide grep) has ever passed or needed an
  exclusion count through it — the `timelines` array IS the already-filtered set, with no side
  channel for what was left out. `0` is genuinely correct there, not a stand-in value.
- `IncidentsService.getOrgMetrics` passes `entries.filter((e) => e.excludedFromMetrics).length` as
  `rollupOrgMetrics`'s required second argument, at the point `entries` already exists, immediately
  before the existing `.filter` + `rollupOrgMetrics` call.
- **Breaking existing exact-shape assertions (FR-007, must fix as part of this feature, not left
  red)**: `libs/org-metrics/test/rollup.spec.ts`'s `toEqual({...})` (its first test, against
  `rollupOrgMetrics([], 0)` — the call site itself must now also pass the required second argument)
  needs `excludedIncidentCount` added to its expected object; other tests in that file assert
  individual fields (`org.totalIncidents`, `org.mttrMs`, …) rather than the full shape and are
  unaffected, but still need the now-required second argument added to every `rollupOrgMetrics(...)`
  call in the file. `apps/core-api/test/integration/incident-metrics-projection.integration-spec.ts`'s
  `expect(projected).toEqual(expected)` needs its locally-computed `expected` value to carry the
  same excluded count the seeded fixture produces (2, from the `demo.marked` + `selfmon.marked`
  events) — done by computing `excludedCount = byIncident.size - includedTimelines.length` from the
  test's own `isExcluded` filter and passing it as `computeOrgMetrics`'s third argument
  (`computeOrgMetrics(includedTimelines, undefined, excludedCount)`), rather than relying on
  `computeOrgMetrics`'s own separate always-0 default (see the required-vs-defaulted distinction
  above) — this test tracks exclusions itself, so it is exactly the kind of caller that must pass
  the real number.

## `computeIncidentMetrics` status fold (`libs/org-metrics/src/metrics.ts`)

Add `status ??= 'open'` handling for `incident.triggered`, guarded so it only fills `status` when
nothing has already set it (mirrors `incident-events.ts`'s `state.status ?? 'open'`, not
`incident.opened`'s own unconditional assignment two lines above it in the same function — see
research.md R1). No other field in `IncidentMetrics` is touched by this branch — `severity` stays
untouched (research.md R2), and `open`/`resolvedAt`/`timeToResolveMs` are derived purely from
`status`/`resolvedAt` as they already are today, so they follow automatically once `status` is
correctly `'open'` instead of `null`.

## Rollout: re-deriving already-persisted rows (FR-006/M1)

Not a schema change. `getOrgMetrics` reads the persisted `incident_metrics` table (research.md R5),
so the code fix alone does not correct rows that already exist.

**Mechanism (senior design review M1, chosen over two alternatives)**: widen `getOrgMetrics`'s
existing lazy-backfill loop (`IncidentsService.getOrgMetrics`, `incidents.service.ts` — the same
loop that already writes a fresh row for a never-folded incident, feature 047 FR-013) so a row it
finds with a persisted `status: null` is added to the same re-fold batch as the never-folded rows,
using the same `writeRollup` call. `writeRollup`'s existing monotonic guard
(`lastSeq: { lte: input.lastSeq }`) accepts this write because re-folding an unchanged timeline
reproduces the identical `lastSeq` — the write is not blocked as a stale-prefix overwrite. Once
healed, `status` is non-null and the row is never selected by this condition again (self-limiting).
No schema change, no new table/column/migration; `rebuildRollupRow`'s write shape (`toRowData`) is
unchanged by this feature — `writeRollup` (not `rebuildRollupRow`) is the write mode used, matching
the existing never-folded branch of the same loop.

**Two mechanisms considered and rejected**:
- *An idempotent `OnModuleInit` sweep*, `BACKGROUND_ROLES`-gated, fire-and-forget (precedent:
  `apps/core-api/src/org-memory/org-memory-backfill.service.ts`) — rejected: an unconditional
  full-tenant scan on every process boot is disproportionate to a fix this narrow, and no existing
  `BACKGROUND_ROLES` role is metrics-shaped.
- *A standalone script + nx `run-commands` target* invoking `rebuildIncidentMetrics(slug)` manually
  (precedent for the DI-instance-method obstacle: `libs/org-memory/scripts/backfill-embeddings.ts`,
  which duplicates fold logic rather than importing a DI-bound service, since this repo has no
  `createApplicationContext` usage anywhere) — rejected because running it means starting a second
  full core-api process on the single t4g.small prod box
  (`dev-deploy-outage-2026-09-05` records that box's fragility under load), a real operational cost
  for a fix this cheap to make self-healing instead.

**Trade-off accepted knowingly**: an incident with neither `incident.opened` nor
`incident.triggered` (Edge Cases: "should not exist") keeps `status: null` by design and would be
re-selected for re-fold on every `getOrgMetrics` read forever, not just once — judged acceptable
since that set is expected to be empty in practice, and the cost of one wasted re-fold-and-rewrite
per read is small relative to the two rejected alternatives' fixed costs.

`rebuildIncidentMetrics(slug)` itself (feature 047 US3) is unchanged and still exists for its
original purpose (an operator-triggered full rebuild) — this feature does not remove or repurpose
it, it simply does not use it as FR-006's rollout mechanism.

## UI-only: `ExclusionNote` component (no new backend type)

A new, small, pure, exported component (`ExclusionNote`, `apps/web/src/features/org/
ExclusionNote.tsx` — co-located with `OrgDashboardPage.tsx`'s existing sibling panels, see plan.md's
Project Structure) taking `excludedIncidentCount: number` as a prop and rendering nothing when it is
`0`. Renders the actual count (FR-001/S5), e.g. "3 demo/self-monitoring incidents are excluded from
these totals." Rendered from `OrgDashboardPage.tsx`'s already-fetched `metrics`, immediately after
the existing `od-cards` stat block — no new frontend state, no new query. Uses the existing
`od-muted` class already used elsewhere on that page for secondary/explanatory text (research.md
R3) — exact current line numbers are intentionally not repeated here, since they have already
shifted at least twice from unrelated intervening features (see spec.md's Clarifications). Extracted
specifically so it is unit-testable without a full-page render (research.md R3 — `apps/web/
jest.config.ts` runs `testEnvironment: 'node'`, confirmed, no jsdom).
