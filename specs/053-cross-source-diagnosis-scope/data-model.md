# Data Model: Diagnosis Scope & Query Routing Follow Configured Sources

No database schema changes. No new persisted entity, no migration. This feature reshapes
two in-memory values already passed through the diagnosis-agent run — described here as
"entities" only in the sense the spec's Key Entities section uses the term.

## RunScope

The set of `(sources, operations, resources)` one diagnosis run is permitted to touch.
Consumed exclusively by `libs/diagnosis-agent/src/guards.mjs` (`inScope`, `isScopedResource`,
`canDiscover`) — its shape is unchanged; only how it is populated changes for live runs.

| Field       | Type       | Description | Change in this feature |
|-------------|------------|-------------|-------------------------|
| `sources`   | `string[]` | Source identifiers the run may address (e.g. `'cloudwatch'`, `'datadog'`) | Was a fixed `['cloudwatch']` constant; becomes, for live runs, the organization's currently configured sources (`SignalsService.listPlugins(tenantId)` → `.source`), with `'cloudwatch'`'s canonical resources kept available whenever CloudWatch is among them |
| `operations`| `string[]` | Provider operation names the run may invoke (e.g. `'getMetricStatistics'`, `'queryMetrics'`) | Was a fixed 2-entry constant; becomes, for live runs, the union of every configured source's own `OperationDescriptor.operation` names (already reported per-plugin by the registry) |
| `resources` | `string[]` | Canonical resource keys the run may reference for provenance/query | Unchanged shape; still a flat allow-list. The canonical CloudFront-5xx keys remain the default/bootstrap set (FR-003); this feature does not add new resource keys for Datadog — Datadog reads go through the generic query path (see `LiveResourceRoute` below), not a resource-key lookup |

**Validation rules** (unchanged, enforced by `guards.mjs`, not touched by this feature):
a `(source, operation, resource)` triple is permitted only if all three are members of the
respective list. A `(source, operation)` discovery pair is permitted only if both are
members of their respective lists — no resource pre-listing required.

**Fixture-mode runs** (`DIAGNOSIS_DATA_SOURCE` unset) are **out of scope for this change** —
they keep reading `SCENARIO.ctx.scope` verbatim (see research.md R1); `RunScope` as
described above only applies to live runs.

## LiveResourceRoute

The existing `LIVE_RESOURCES` per-canonical-key resolver (`apps/core-api/src/diagnosis/live-data.ts`),
extended with an explicit owning source per entry.

| Field       | Type                              | Description | Change in this feature |
|-------------|------------------------------------|-------------|--------------------------|
| `source`    | `string`                          | The provider this canonical resource key resolves against | **New field.** All existing entries are `'cloudwatch'` — no behavior change for any existing key |
| `operation` | `string`                          | The provider operation to invoke | Unchanged |
| `params`    | `() => Record<string, unknown>`   | Builds the provider-specific call parameters | Unchanged |

A query for a resource key present in this map is routed to its recorded `source`
regardless of what `i.source` the caller supplied (preserves both existing call sites —
`chat-reaction.service.ts`, `verification.service.ts` — which pass no `source` at all). A
query for a resource NOT present in this map falls through to the generic route below.

## Generic query route (no new named entity — a code path)

When `i.resource` is not a `LiveResourceRoute` key, the query port calls
`signals.invoke(i.source, i.operation, i.params, tenant, incidentId)` directly, using the
`source`/`operation` the model supplied through `query_metric`'s existing `inputSchema`
fields (no schema change to the tool). This is how a Datadog (or future Coralogix/Azure/GCP)
resource is read — no new per-source resource-to-params table is introduced (research.md R3).

## ConnectedPlugin (existing type, read not modified)

`libs/signals/src/registry/registry.ts`'s `{ source: string; operations: OperationDescriptor[] }`,
already returned by `SignalsService.listPlugins(tenantId)`. This feature reads it to build
`RunScope`; it does not change its shape or how it is populated.
