# Data Model: Data Source SDK

**Feature**: `20260906-204144-data-source-sdk` | **Date**: 2026-09-06 | Grounded in `research.md`.

Two of the entities below are persisted (one new table, one JSON field on an existing row); the
rest are in-process types in `libs/signals` that flow through the catalog. Nothing here changes
the incident timeline's schema except one additive enum member.

---

## 1. In-process types (`libs/signals`)

### `SourceKind`
```ts
export type SourceKind = 'metrics' | 'logs' | 'changes' | 'chat';
```

### `OperationDescriptor` (extended, `libs/signals/src/model/raw.ts`)
| Field | Type | Change | Notes |
|---|---|---|---|
| `operation` | string | as today | provider's own name |
| `description` | string | as today | |
| `params` | Record<string,string> | as today | hints only |
| `kind` | `SourceKind` | **new, required** | every plugin's literal array gains it; the synthesized bootstrap descriptors in `live-data.ts:193` too |
| `canonical` | `'list' \| 'range' \| 'streams'` | **new, optional** | marks which native op backs a canonical call, so prompts and codegen can prefer it |
| `window` | `WindowSpec` | declared today, never populated; now filled from the plugin's own static table | |

Validation (conformance): `kind` present on every descriptor; a descriptor with `canonical`
must belong to a plugin implementing that kind's capability; `window` present whenever the
descriptor's params include the plugin's declared start/end names.

### `WindowSpec` (unchanged shape, moved ownership)
Unchanged fields (`start`, `end`, `step?`, `format`, `stepFormat?`, `minStepSeconds?`). Each
plugin class exports `static readonly WINDOWS: Record<string, WindowSpec>` keyed by operation;
`windowDescriptorFor(source, operation)` reads a static map built from those exports at module
load (`libs/signals/src/model/window.ts`). `OPERATION_WINDOWS` is removed.

### `RawSeries` and `LogEntry` (new home `libs/signals/src/model/shapes.ts`)
```ts
export interface RawSeries { label: string; unit?: string; points: Array<{ t: string; v: number }> }
export interface LogEntry  { t: string; line: string; labels?: Record<string, string>; stream?: string }
```
`RawSeries` is re-exported from `libs/dashboard-engine` so `host.ts:18` keeps compiling.
Invariants (enforced by conformance on fixtures): `points` sorted ascending by `t`, `t` is ISO
8601, `v` finite; `entries` sorted ascending by `t`.

### `MetricsSource`, `LogsSource` (`libs/signals/src/plugins/kinds.ts`)
```ts
export interface WindowBounds { fromMs: number; toMs: number }
export interface MetricsCapability {
  list(filter: { namespace?: string; match?: string }, ctx: TenantContext): Promise<RawResult>;
  /** `expr` for query-language sources (PromQL, a Datadog query); `selector` for sources that
   *  address a metric by provider-shaped fields (CloudWatch: Namespace, MetricName, Dimensions).
   *  A source documents which it takes on its `canonical: 'range'` descriptor. */
  range(q: { expr?: string; selector?: Record<string, unknown>; window: WindowBounds; step?: number }, ctx: TenantContext): Promise<RawResult>;
  instant?(q: { expr?: string; selector?: Record<string, unknown>; atMs?: number }, ctx: TenantContext): Promise<RawResult>;
  readonly window: WindowSpec;
  toSeries?(raw: unknown): RawSeries[] | undefined;
}
export interface LogsCapability {
  streams(filter: { prefix?: string; label?: string }, ctx: TenantContext): Promise<RawResult>;
  range(q: { query: string; window: WindowBounds; limit?: number }, ctx: TenantContext): Promise<RawResult>;
  readonly window: WindowSpec;
  toEntries?(raw: unknown): LogEntry[] | undefined;
}
export interface MetricsSource extends SourcePlugin { readonly metrics: MetricsCapability }
export interface LogsSource    extends SourcePlugin { readonly logs: LogsCapability }
export function isMetricsSource(p: SourcePlugin): p is MetricsSource;
export function isLogsSource(p: SourcePlugin): p is LogsSource;
```
`expr` is the source's own query language (PromQL, LogQL, a Datadog query string); CloudWatch
takes a `selector`. Canonical calls always delegate to `invoke()` so audit, scope and provenance
are identical.

Which bundled plugin implements what:

| Plugin | `metrics` | `logs` | other kinds on descriptors |
|---|---|---|---|
| cloudwatch | list=`listMetrics`, range=`getMetricStatistics` | streams=`describeLogGroups`, range=`filterLogEvents` | `changes` (`lookupEvents`), `metrics` (`describeTargetHealth`, `describeServices`) |
| datadog | list=`listMetrics` (new native op, Datadog v1 `GET /api/v1/metrics`), range=`queryMetrics` | streams=`listLogIndexes` (new native op, `GET /api/v2/logs/config/indexes`), range=`listLogs` | |
| coralogix | not declared (query surface only) | streams=`discover`, range=`query` | |
| prometheus | list=`listMetrics`, range=`rangeQuery`, instant=`instantQuery` | none | `metrics` (`listAlerts`) |
| loki | none | streams=`listLabels` (already advertised; the `describeLogGroups` alias is dropped), range=`queryRange` | |
| grafana | range=`queryDatasource` when a Prometheus-type datasource exists (listed via `listDatasources`) | range=`queryDatasource` for a Loki-type | proxy: capabilities computed at construction from stored datasource list |
| sentry | none | none | descriptors `kind: 'logs'` (`listIssues`, `listIssueEvents` are event streams; no canonical capability) |
| github | none | none | `changes` |
| buzz | none | none | `chat` |
| remote | from stored capabilities | from stored capabilities | any |
| fake | yes | yes | reaches tenants through a `FakeIntegrationAdapter` (dev flag) + `SOURCE_TO_INTEGRATION` + a `buildRegistry` branch |

Datadog gains two native read operations (`listMetrics`, `listLogIndexes`) so both canonical
list calls exist; both are read-only endpoints of the official client already in use.

### `ConnectedPlugin` (catalog entry, `libs/signals/src/registry/registry.ts`)
Unchanged fields plus `kinds: SourceKind[]` (derived: the distinct kinds of its descriptors).

---

## 2. Remote connection (stored in `integration_configs.non_secrets`)

Integration id `remote-source`; source tag `remote`. One row per connection (existing
`@@unique([tenantId, integrationId, connectionId])`).

| `nonSecrets` field | Type | Notes |
|---|---|---|
| `baseUrl` | string (url) | trailing slashes stripped |
| `transport` | `'http' \| 'grpc'` | |
| `sourceName` | string | the service's self-reported `source` from capabilities, for labels |
| `capabilities` | `{ kinds: SourceKind[]; operations: OperationDescriptor[]; protocolVersion: string; capturedAt: string }` | written from `HealthResult.data` on configure and on every health check (research R6) |
| secrets | `bearerToken?`, `clientCert?`, `clientKey?` | via the existing secret-manager path; names in `secret_keys` |

Lifecycle: configure → verify (health + capabilities) → configured. Health check re-captures
capabilities; a query against an operation absent from the stored list is refused before the
network (`unknown operation`).

---

## 3. `source_installs` (new table, migration `0057_source_installs`)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | uuid7 like other tables |
| `tenant_id` | uuid, FK `organizations(id) ON DELETE RESTRICT` | RLS key |
| `source_id` | text | the integration id (`datadog`, `remote-source`, …) |
| `installed` | boolean | |
| `changed_by` | text | user sub |
| `changed_at` | timestamptz | |
| unique | `(tenant_id, source_id)` | |

Semantics: **no row = installed** (default on, no backfill; 0055 convention). RLS
`tenant_isolation` policy + `FORCE ROW LEVEL SECURITY` + `GRANT … TO landfall_app`, byte-identical
to `0056_buzz_integration`.

Prisma model `SourceInstall` mapped to `source_installs`.

Read helper `resolveInstalled(row | null): boolean` in `libs/contracts/src/dto/marketplace.ts`.

Audit: `marketplace.source.installed` / `marketplace.source.uninstalled` with metadata
`{ sourceId, before, after }`; `uninstall` refused (409) while a configured connection exists.

### `MarketplaceListing` (API shape, computed, not stored)
```ts
{ id, name, kinds: SourceKind[], transport: 'hosted' | 'bundled', docsPath?, installed: boolean,
  connectionCount: number, changedAt?: string, changedBy?: string }
```

---

## 4. Trigger: `SourceTriggerPayload` (protocol) and timeline impact

```ts
{ landfallSource: 'remote', connectionId: string, title: string,
  severity: 'sev1' | 'sev2' | 'sev3' | 'sev4', occurredAt?: string, entityHints?: string[],
  dedupKey?: string, summary?: string, url?: string, kind?: 'trigger' | 'recovery' }
```
Normalizes to `NormalizedTrigger { source: 'remote', externalRef: { system: 'remote:<connectionId>',
id: dedupKey ?? contentHash, url }, deliveryIdSource: dedupKey ? 'provider' : 'derived',
severityHints: { priority: severity }, kind }`.

`TriggerSourceSchema` gains `'remote'` (additive; existing payloads keep validating; a replay is
byte-identical). No new timeline event types. `resolveSeverity()` gains a `remote` arm with basis
`remote connection=<id> severity=<sev>`.

---

## 5. Signals audit and denial (unchanged shapes, new actors)

`signals.invoke` audit rows (`signals.service.ts:246-263`) get two new attribution forms:
`agentInstanceId` from an Edge join (as today) and `'mcp-grant:<grantId>'` from the hosted
connector. Denials: new reason strings `not-installed` (source uninstalled for the org),
`kind-not-declared` (canonical call on a source without that capability), `unknown-operation`
(remote op not in stored capabilities).

---

## 6. Edge daemon verbs and tools (contract, no storage)

| Tool (`mcp-serve`) | Daemon verb | Control-plane call |
|---|---|---|
| `get_signal_catalog` | `signals.catalog` | `GET /o/:slug/incidents/:id/plugins?agentInstanceId=` |
| `query_signals` | `signals.query` | `POST /o/:slug/incidents/:id/plugins/:source/invoke` with `agentInstanceId` in the body |

Both are `TOOL_VERBS` (they await the network, so they cannot be `READ_VERBS`); `FORBIDDEN_VERBS` is unchanged.

---

## 7. State transitions

**Remote connection**: `unconfigured → verifying → configured(connected) ⇄ configured(failed) → removed`.
Reads allowed only in `configured(connected)`; a failed health leaves the row but refuses reads
with the health detail as the reason.

**Marketplace install**: `installed (implicit) → uninstalled → installed`. Uninstall blocked by
`connectionCount > 0`.

**Signals grant** (existing): `minted on join → revoked on leave or resolve`. The catalog route
now observes it too.
