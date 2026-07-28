# Phase 1 Data Model: SLO & Error-Budget Engine

## SLO Definition (persisted, tenant-scoped, RLS-protected, audited)

New Prisma model `SloDefinition`, mapped to table `slo_definitions`, migration `NNNN_slo_definitions`.
Mirrors the existing `organizations`/`incidents` RLS pattern exactly (see `libs/persistence/prisma/schema.prisma`).

```prisma
model SloDefinition {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  createdAt   DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt   DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)

  name        String   // human label, e.g. "checkout-availability"
  source      String   // signal plugin source, e.g. "cloudwatch" | "datadog" (libs/signals)
  operation   String   // the plugin operation invoked for reads, e.g. "getMetricStatistics"
  params      Json     // operation-specific params passed to PluginRegistry.invoke (provider-shaped)

  // Good/bad field mapping into that operation's RAW response shape (Clarifications:
  // caller-supplied, no platform-side normalization). Dot-path strings resolved by
  // libs/slo's extract.ts against RawResult.raw.
  totalCountPath String @map("total_count_path")
  badCountPath   String @map("bad_count_path")

  objectiveBps Int      @map("objective_bps") // objective as basis points, e.g. 9990 = 99.90%
  windowDays   Int      @map("window_days")   // rolling SLO window, e.g. 30

  organization Organization @relation(fields: [tenantId], references: [id])

  @@index([tenantId])
  @@map("slo_definitions")
}
```

**Notes**:
- `objectiveBps` (integer basis points) avoids floating-point objective values in the schema —
  matches the codebase's general preference for explicit integer units (e.g. `Int` durations
  elsewhere) over floats in persisted data.
- No `@@unique` constraint on `(tenantId, name)` in this slice — duplicate names are allowed (spec
  Edge Cases: two SLOs may reference the same signal; nothing in the spec requires name uniqueness).
  Can be tightened later without a breaking change.
- **RLS**: `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` + a `tenant_isolation` policy
  identical in shape to every existing tenant table's policy (`current_setting('app.tenant_id')`-based,
  per `libs/persistence/prisma/migrations/0001_init/migration.sql`).
- **Audit**: creation/update/delete go through `SloDefinitionsService`, called from `SloController`
  endpoints guarded by `PoliciesGuard`/`RequirePermission('admin', …)` (mirrors
  `guest-join.controller.ts`); the global `AuditInterceptor` records every mutating call automatically
  — no bespoke audit code needed (Constitution IV, satisfied via the existing mechanism).

## Burn-Rate Result (derived, ephemeral — NOT persisted as new rows/events)

Pure TypeScript types in `libs/slo/src/types.ts`, computed fresh by `computeBurnRate` and cached
**latest-only**, in-process, per SLO by `SloEvaluatorService` (a plain `Map<sloId, BurnRateResult>` is
sufficient for this slice — no new table; see plan.md/research.md for why this is ephemeral by
design).

```typescript
export interface BurnWindow {
  /** Window label, e.g. "fast" | "slow". */
  label: string;
  /** Long lookback in this window pair, e.g. "1h" | "6h" (ISO 8601 duration or ms — impl detail). */
  longMs: number;
  /** Short lookback in this window pair, e.g. "5m" | "30m". */
  shortMs: number;
}

export interface WindowSample {
  /** total events observed in this window */
  total: number;
  /** bad/failed events observed in this window */
  bad: number;
}

export interface WindowResult {
  window: BurnWindow;
  /** burn multiple for this window, or null when indeterminate (insufficient data). */
  burnMultiple: number | null;
  indeterminate: boolean;
}

export interface BurnRateResult {
  sloId: string;
  evaluatedAt: string; // ISO timestamp of this evaluation tick
  /** remaining budget as a fraction of the objective's allowed error budget, 0..1 (or null if indeterminate for the whole SLO window). */
  remainingBudgetFraction: number | null;
  /** per-window results (fast + slow, per research.md's default pairing). */
  windows: WindowResult[];
  /** overall burn multiple used for headline display — the max across windows (worst case), or null. */
  burnMultiple: number | null;
  /** projected ms until budget exhaustion at the current burn rate, or null ("not projected to breach"). */
  projectedBreachMs: number | null;
  /** true if the underlying signal read was partial/unavailable this tick (spec US3#3 staleness). */
  stale: boolean;
  /** provenance: the RawResult(s) this evaluation was computed from (source/operation/fetchedAt). */
  provenance: Array<{ source: string; operation: string; fetchedAt: string }>;
}
```

**Purity contract** (Constitution VII / spec FR-003/FR-004): `computeBurnRate(def, windowSamples: Record<windowLabel, WindowSample>): BurnRateResult` (or equivalent signature) takes only its
arguments — no clock reads, no I/O, no randomness beyond what's already embedded in its inputs. The
*evaluator service* (impure: does the signal read + timestamps) is a thin NestJS wrapper that calls
this pure function; the function itself is what's unit-gated.

## Relationship to existing entities

- `SloDefinition.tenantId` → `Organization.id` (same FK pattern as every other tenant table).
- `SloDefinition.source`/`operation`/`params` are passed straight through to
  `PluginRegistry.invoke(source, operation, params, ctx)` (`libs/signals`) — no new signal
  abstraction; an SLO Definition is simply a saved, reusable read + a good/bad interpretation of that
  read's raw result.
- The `w-error-budget` widget consumes a `BurnRateResult` (read from `SloEvaluatorService`'s latest
  cache via the `SloController`) and renders it as three `stat` widgets (remaining budget %, burn
  multiple, projected time-to-breach) using the existing `stat` widget contract from
  `libs/dashboard-engine` — no new `WidgetType` is added to `WIDGET_TYPES`. A burn-multiple-over-time
  `chart` is explicitly deferred (would require persisting a result history, which this slice
  deliberately does not do — see Clarifications); MVP is stat-only.
