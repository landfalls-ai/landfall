# Contract: Read-Only, Credential-Proxied Signal Query (feature 002)

**Requirement**: FR-005–FR-011. The single normalized way to read metrics/logs/changes for an entity — the seam feature 003's sandboxed dashboard code will call. **Read-only**; callers never hold source credentials.

## In-process interface (`@situ/signals`)

The primary surface is an injectable TypeScript service (feature 003's sandbox is granted this, never raw SDK/creds):

```ts
interface SignalsService {
  // Read a normalized metric time-series for an entity + window.
  getMetric(q: MetricQuery, ctx: TenantContext): Promise<MetricResult>;
  // Search normalized logs.
  getLogs(q: LogQuery, ctx: TenantContext): Promise<LogResult>;
  // Fetch recent correlated changes (deploys/config/infra).
  getChanges(q: ChangeQuery, ctx: TenantContext): Promise<ChangeResult>;
}
```

- Every call is **tenant-scoped** (from `ctx`) and **audited**.
- The service delegates to the **credential-proxy**, which owns the Datadog/AWS clients (creds from the secret store); the caller passes only the query.
- **Read-only**: no method mutates any external system; adapters expose read commands only (FR-007/FR-022).
- **Graceful degradation** (FR-010): results carry `partial` + `missing[]` rather than failing wholesale.

## Query & result shapes

```
MetricQuery  { entity: EntityRef, window: {from,to}, name, statistic?, dimensions? }
LogQuery     { entity: EntityRef, window: {from,to}, filter?/pattern?, limit? }
ChangeQuery  { entity: EntityRef, window: {from,to}, types?: ('deploy'|'config'|'infra')[] }

MetricResult { source, partial, missing[], series: { unit, dimensions, points: {t,value}[] } }
LogResult    { source, partial, missing[], entries: { t, message, fields }[] }
ChangeResult { source, partial, missing[], changes: { type, at, entity, summary, source }[] }
EntityRef    { kind, id, relations? }
```

## Thin read endpoint (for the frontend/clients)

A tenant-scoped, session-guarded read endpoint mirrors the service for non-agent clients:

```
GET /o/{slug}/incidents/{id}/signals/metric?name=&from=&to=&stat=&dim=
GET /o/{slug}/incidents/{id}/signals/logs?from=&to=&filter=
GET /o/{slug}/incidents/{id}/signals/changes?from=&to=&types=
```

- Guarded by `SessionAuthGuard` + active-membership; entity resolved from the incident.
- Returns the normalized result shapes above. Read-only (GET only).

## Adapter contract (internal)

Each source adapter implements the same read interface and maps its source into the model:
- **CloudWatch/AWS** (`cloudwatch`): CloudWatch metrics/statistics, CloudWatch Logs filter, ELBv2 target health, CloudFront/CloudTrail reads → LocalStack via endpoint config.
- **Datadog** (`datadog`): metrics query + logs search via the Datadog API client → mock endpoint for the sim.
Adapters are registered by source; the proxy selects/merges per query. Adding an adapter is additive (no interface change).
