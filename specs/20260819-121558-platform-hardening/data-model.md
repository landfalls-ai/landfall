# Data Model: Platform Hardening

No new persisted domain entities. This feature touches configuration schema, request-handling
middleware, and tracing instrumentation on existing services — no new Postgres table, no new
migration, no change to the incident event log or any projection.

The closest thing to "data" this feature introduces is (1) new/changed keys in the shared
zod-validated config schema, and (2) the shapes of two small new in-repo types. Both are recorded
here for completeness, matching the level of detail a real data model would carry for a
config-schema change.

## 1. Config schema deltas (`libs/config/src/config.schema.ts`)

| Key | Type | Default | New / Changed | Notes |
|---|---|---|---|---|
| `PORT` | `z.coerce.number().int().optional()` | *(none — stays optional)* | New | Deliberately optional, not defaulted in the shared schema, because `core-api` (live default 3001) and `sandbox-worker` (live default 3005) disagree. Each `main.ts` keeps its own literal fallback; the schema's job is validation only (a non-numeric value fails boot), not supplying the default. See research.md R1. |
| `OTEL_SDK_DISABLED` | `z.string().default('false')` | `'false'` | New | Matches the house string-flag pattern (`VOICE_AUDIO_ENABLED`, `SELFMON_ENABLED`) — read as `=== 'true'` at the call site, not a `z.boolean()`. |
| `OTEL_TRACES_EXPORTER` | `z.enum(['otlp', 'none']).default('otlp')` | `'otlp'` | New | `telemetry.ts` only distinguishes `'none'` from everything else; `'otlp'` is included as the one other value that is both meaningful and actually deployed (AWS sets `'none'` on every environment today — see research.md R3). An unsupported value (`console`, `zipkin`, a typo) is a deliberate hard boot failure, not silently tolerated — the fail-loud trade this feature's Clarifications chose. |
| `OTEL_METRICS_EXPORTER` | `z.enum(['otlp', 'none']).default('none')` | `'none'` | New (optional to include) | Documentation/consistency only — `telemetry.ts` never constructs a metric reader, so this key has **no functional effect** in this codebase today. Included in the schema so it is discoverable and validated like its sibling, not because it changes behavior. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `z.string().default('http://localhost:4318')` | *(unchanged)* | Existing, now actually consumed | Already in the schema and accessored (`AppConfigService.otelExporterOtlpEndpoint`); `telemetry.ts` is changed to read the validated value instead of re-reading `process.env` against its own duplicated default constant. |

`.env.example` gains `PORT`, `OTEL_SDK_DISABLED`, `OTEL_TRACES_EXPORTER` (and `OTEL_METRICS_EXPORTER`
if included), following the file's existing `# Section` / `# explanatory sentence` / `KEY=value`
convention, with any intentionally-off default left commented per existing style
(e.g. `# OTEL_SDK_DISABLED=false`).

No existing config key's type, default, or accessor changes. `MCP_GATEWAY_RATE_LIMIT`,
`WEB_BASE_URL`, `PUBLIC_BASE_URL`, `REDIS_URL`, `MCP_GATEWAY_ENABLED`, `SELFMON_ENABLED`,
`TENANT_IDP_ENABLED` all already exist and are reused as-is — only which code path reads them
changes.

## 2. New in-repo types (not persisted, request/process-lifetime only)

### `RedisThrottlerStorage` (`apps/core-api/src/rate-limit/redis-throttler-storage.ts`)

Implements `@nestjs/throttler`'s `ThrottlerStorage` interface (one method):

```ts
interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

interface ThrottlerStorage {
  increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord>;
}
```

Backed by a lazily-connected `ioredis` client (`AppConfigService.redisUrl`), using Redis
`INCR`/`PEXPIRE`-family commands keyed by `<prefix>:<key>` where `<prefix>` is a fixed namespace in
production and a per-test-run value under `NODE_ENV === 'test'` (see contracts/throttler-storage.md
and spec.md FR-015). On any Redis error, `increment` catches and returns a synthetic "not blocked"
`ThrottlerStorageRecord` (`{ totalHits: 0, timeToExpire: ttl / 1000, isBlocked: false,
timeToBlockExpire: 0 }`) and logs a warning — the fail-open contract FR-013 requires, implemented
once, inherited by every guard that uses this storage (the global `ThrottlerGuard` and
`McpThrottlerGuard`).

### CORS allow-list function (`apps/core-api/src/cors/cors-allow-list.ts`)

```ts
function buildCorsOriginCheck(
  config: Pick<AppConfigService, 'webBaseUrl' | 'publicBaseUrl'>,
  nodeEnv: string,
): (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => void
```

A pure function of config + `NODE_ENV`, returning the `origin` callback shape both
`app.enableCors({ origin })` and a `cors.origin` server option accept. No network I/O, no Nest
dependency — directly unit-testable, and shared by both `main.ts`'s `enableCors` call and
`RedisIoAdapter.createIOServer`'s `options.cors.origin`, so the REST and WebSocket allow-lists
cannot drift apart (see contracts/cors-allow-list.md).

### `withSpan` (extended, not new — `libs/observability/src/propagation.ts`)

```ts
// Before
function withSpan<T>(name: string, fn: () => Promise<T> | T): Promise<T>

// After (additive, backward-compatible)
function withSpan<T>(
  name: string,
  fn: () => Promise<T> | T,
  attributes?: Record<string, string | number | boolean>,
): Promise<T>
```

`attributes`, when present, is passed into `tracer.startSpan(name, { attributes })`. Every existing
(zero, per research.md R6) call site is unaffected; this is a strictly additive signature change.
