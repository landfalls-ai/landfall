import {
  diag,
  DiagConsoleLogger,
  DiagLogLevel,
  trace,
  Tracer,
} from '@opentelemetry/api';
import { validate } from '@landfall/config';
// Types only: the instrumentation module itself loads with the SDK, lazily, in initTelemetry.
import type { ExpressLayerType } from '@opentelemetry/instrumentation-express';
import type { LogRecordProcessor } from '@opentelemetry/sdk-logs';

let currentServiceName: string | undefined;
let sdkRef: import('@opentelemetry/sdk-node').NodeSDK | undefined;
let shutdownHooksRegistered = false;

/**
 * Default OTLP/HTTP collector endpoint (base URL). The trace signal is exported
 * to `${endpoint}/v1/traces`. Mirrors `OTEL_EXPORTER_OTLP_ENDPOINT` in
 * `.env.example` and the `@landfall/config` schema.
 */
const DEFAULT_OTLP_ENDPOINT = 'http://localhost:4318';

/**
 * Hardening pass (issue #166): `initTelemetry` runs as the FIRST statement of
 * each service's `bootstrap()`, before `NestFactory.create` — so it cannot use
 * `AppConfigService` (DI does not exist yet). What it CAN do is call
 * `libs/config`'s own exported `validate(process.env)` directly (no Nest
 * dependency), which is what this function does — a single source of truth
 * for the key names/defaults/enum, shared with the schema every other service
 * reads. `@landfall/config` has no dependency on `@landfall/observability`, so
 * this is a new, acyclic package edge (research.md R3).
 *
 * IMPORTANT: this reads the validated value for OUR OWN decision-making below
 * — it deliberately does NOT delete, rewrite, or otherwise normalize
 * `process.env`. In the `'none'` branch, `traceExporter` is simply omitted
 * from `NodeSDK`'s options, at which point the OpenTelemetry SDK itself reads
 * `process.env.OTEL_TRACES_EXPORTER` to decide not to export. If this function
 * ever stopped leaving that variable set in `process.env`, the SDK's own
 * default (OTLP) would reassert itself and the exporter retry loop closed in
 * feature 040 T008 would come straight back.
 */
function readTelemetryConfig() {
  return validate(process.env);
}

/** True when telemetry is explicitly disabled via `OTEL_SDK_DISABLED=true`. */
function isDisabled(): boolean {
  return readTelemetryConfig().OTEL_SDK_DISABLED === 'true';
}

/** The `service.namespace` every Landfall service reports under. */
export const SERVICE_NAMESPACE = 'landfall';

/** The resource attributes Landfall itself sets; the env detector's are merged over them. */
export function baseResourceAttributes(serviceName: string): Record<string, string> {
  return { 'service.name': serviceName, 'service.namespace': SERVICE_NAMESPACE };
}

/**
 * Options for `getNodeAutoInstrumentations`. Express middleware layers are not traced: every
 * `app.use` (body parsers, helmet, CORS, the trace-context middleware) made a span on every
 * request, about twenty per request locally (7,791 `jsonParser` spans for 370 requests), and
 * none of them says anything the request span does not. Routers and request handlers are
 * still traced, so `http.route` and the handler spans stay.
 */
export function autoInstrumentationConfig(): {
  '@opentelemetry/instrumentation-express': { ignoreLayersType: ExpressLayerType[] };
} {
  return {
    '@opentelemetry/instrumentation-express': { ignoreLayersType: ['middleware' as ExpressLayerType] },
  };
}

/**
 * Options for `PrismaInstrumentation`. Prisma's engine traces its own serialization and pool
 * checkout as spans of their own: locally (background jobs, no traffic) that was five spans
 * for every operation, about 17,000 in two minutes, and none of them is where a query's time
 * goes. The operation, transaction and `db_query` spans (with the SQL) stay.
 */
export const PRISMA_IGNORED_SPAN_TYPES = [
  'prisma:client:serialize',
  'prisma:engine:serialize',
  'prisma:engine:response_json_serialization',
  'prisma:engine:connection',
] as const;

export function prismaInstrumentationConfig(): { ignoreSpanTypes: string[] } {
  return { ignoreSpanTypes: [...PRISMA_IGNORED_SPAN_TYPES] };
}

/**
 * The log record processors for one `OTEL_LOGS_EXPORTER` value: one batching OTLP/HTTP
 * exporter to `${endpoint}/v1/logs` for `otlp`, none for `none`. Never `undefined` (see the
 * `logRecordProcessors` comment in `initTelemetry`).
 */
export function logRecordProcessorsFor(exporter: 'otlp' | 'none', endpoint: string): LogRecordProcessor[] {
  if (exporter !== 'otlp') return [];
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { BatchLogRecordProcessor } = require('@opentelemetry/sdk-logs') as typeof import('@opentelemetry/sdk-logs');
  const { OTLPLogExporter } =
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('@opentelemetry/exporter-logs-otlp-http') as typeof import('@opentelemetry/exporter-logs-otlp-http');
  return [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter({ url: `${endpoint.replace(/\/+$/, '')}/v1/logs` }) })];
}

/**
 * Real OpenTelemetry SDK bootstrap (T083 / US9).
 *
 * Starts a {@link NodeSDK} that:
 *  - stamps every span with `service.name = serviceName` on the Resource,
 *  - exports spans over OTLP/HTTP to the OpenTelemetry Collector
 *    (`OTEL_EXPORTER_OTLP_ENDPOINT`, default {@link DEFAULT_OTLP_ENDPOINT}),
 *  - enables the Node auto-instrumentations (incoming/outgoing HTTP, Express,
 *    NestJS, …) so requests are traced without touching business code,
 *  - installs a W3C TraceContext + Baggage composite propagator as the GLOBAL
 *    propagator. This is what serialises `traceparent`/`tracestate`/`baggage`
 *    onto outbound HTTP headers and extracts them from inbound requests, so
 *    spans emitted by different Landfall services stitch into ONE distributed trace.
 *
 * Resilient by design: a disabled flag (`OTEL_SDK_DISABLED=true`) skips startup
 * entirely, and any error while starting the SDK or reaching the exporter is
 * swallowed/logged rather than crashing the host application. Exporter delivery
 * happens on a background batch, so an unreachable collector never blocks or
 * fails a request.
 */
export function initTelemetry(serviceName: string): void {
  currentServiceName = serviceName;

  // Route OTel internal diagnostics through the console at a conservative level.
  diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR);

  if (isDisabled()) {
    // Explicitly disabled (e.g. in the integration test env). Leave the global
    // API in its no-op state: `getTracer()` still works and returns no-op spans,
    // and no exporter/instrumentation is wired up, so the app is unaffected.
    diag.debug(`[telemetry] OTEL_SDK_DISABLED=true — skipping SDK start for ${serviceName}`);
    return;
  }

  if (sdkRef) {
    // Idempotent: never start two SDKs in one process.
    return;
  }

  try {
    // Imported lazily so that a disabled deployment never even loads the heavy
    // SDK graph, and so the no-op path above stays dependency-free.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { NodeSDK } = require('@opentelemetry/sdk-node') as typeof import('@opentelemetry/sdk-node');
    const { PrismaInstrumentation } =
      require('@prisma/instrumentation') as typeof import('@prisma/instrumentation');
    const { getNodeAutoInstrumentations } =
      require('@opentelemetry/auto-instrumentations-node') as typeof import('@opentelemetry/auto-instrumentations-node');
    const { OTLPTraceExporter } =
      require('@opentelemetry/exporter-trace-otlp-http') as typeof import('@opentelemetry/exporter-trace-otlp-http');
    const { resourceFromAttributes } =
      require('@opentelemetry/resources') as typeof import('@opentelemetry/resources');
    const {
      CompositePropagator,
      W3CTraceContextPropagator,
      W3CBaggagePropagator,
    } = require('@opentelemetry/core') as typeof import('@opentelemetry/core');

    const telemetryConfig = readTelemetryConfig();
    const endpoint = (
      telemetryConfig.OTEL_EXPORTER_OTLP_ENDPOINT ?? DEFAULT_OTLP_ENDPOINT
    ).replace(/\/+$/, '');

    const sdk = new NodeSDK({
      // `service.name` plus `service.namespace=landfall`, so a backend that holds several
      // products' telemetry can tell Landfall's `core-api` from anyone else's without a rename
      // (Landfall's own rules and dashboards key on `core-api`). This is the BASE resource:
      // `NodeSDK` merges the env detector's resource over it (autoDetectResources defaults to
      // true), so `OTEL_RESOURCE_ATTRIBUTES` (e.g. `deployment.environment=local`, or another
      // `service.namespace`) is honoured and wins on a collision.
      resource: resourceFromAttributes(baseResourceAttributes(serviceName)),
      // `OTEL_TRACES_EXPORTER=none` keeps the SDK RUNNING but stops it shipping
      // spans anywhere. That distinction matters: `OTEL_SDK_DISABLED=true` would
      // also stop the export, but it skips SDK startup entirely, so no span is
      // ever active — and `StructuredLogger` reads `traceId`/`spanId` off the
      // ACTIVE SPAN. Disabling the SDK therefore silently strips trace ids from
      // every log line, which is exactly the correlation feature 039 relies on
      // (contracts/log-groups.md's guaranteed-queryable field set).
      //
      // With no exporter the tracer provider still records spans and still
      // propagates W3C context, so ids keep landing in the logs while nothing is
      // sent over the wire. This is the intended posture for an environment with
      // no collector: dev has none, and its core-api was retrying OTLP against a
      // dead localhost:4318 every ~30s, writing a full stack trace each time
      // (~5 MB/day, ~15% of the 34 MB/day log-ingest alarm budget).
      ...(telemetryConfig.OTEL_TRACES_EXPORTER === 'none'
        ? {}
        : {
            traceExporter: new OTLPTraceExporter({
              url: `${endpoint}/v1/traces`,
            }),
          }),
      // W3C TraceContext carries `traceparent`/`tracestate`; Baggage carries
      // `baggage`. Registered as the global composite propagator so BOTH the
      // auto HTTP instrumentation and our explicit helpers inject/extract them.
      textMapPropagator: new CompositePropagator({
        propagators: [
          new W3CTraceContextPropagator(),
          new W3CBaggagePropagator(),
        ],
      }),
      instrumentations: [
        getNodeAutoInstrumentations(autoInstrumentationConfig()),
        // One span per Prisma operation and per database query, under the request that
        // caused it, so a slow request's trace says which query was slow.
        new PrismaInstrumentation(prismaInstrumentationConfig()),
      ],
      // The structured logger's records as OTel log records (`StructuredLogger.emit`), each
      // stamped with the active span's trace and span ids by the SDK. Always passed, even
      // empty: left out, `NodeSDK` builds processors from `OTEL_LOGS_EXPORTER` itself, and its
      // default there is `otlp`, so every environment would start exporting logs unasked.
      logRecordProcessors: logRecordProcessorsFor(telemetryConfig.OTEL_LOGS_EXPORTER, endpoint),
    });

    // 20260824-otel-collector (T015, research.md R7): metric readers are deliberately NOT
    // constructed here. `NodeSDK` above passes no `metricReaders`/`metricReader` option, which
    // means `@opentelemetry/sdk-node` falls back to its OWN `getMetricReadersFromEnv()` and reads
    // `OTEL_METRICS_EXPORTER` (a comma-separated list — `otlp`, `console`, `prometheus`, `none`)
    // straight from `process.env` itself, the same way it already reads `OTEL_TRACES_EXPORTER`
    // via the SDK's global env-driven config. `otlp,prometheus` therefore starts BOTH a metric
    // reader that pushes to the Collector over OTLP AND an `@opentelemetry/exporter-prometheus`
    // reader — already a transitive dependency of `@opentelemetry/sdk-node`, so no import of ours
    // is needed. The Prometheus reader runs its OWN HTTP server (default `0.0.0.0:9464/metrics`,
    // overridable only via `OTEL_EXPORTER_PROMETHEUS_PORT`/`_HOST`) — it is NOT a route on this
    // service's own Nest app (port 3001) and is therefore never proxied by Caddy. `libs/config`'s
    // schema (`config.schema.ts`) is what actually gates which values are accepted; this function
    // never touches OTEL_METRICS_EXPORTER's value beyond reading it for the debug line below.
    sdk.start();
    sdkRef = sdk;
    const tracesOff = telemetryConfig.OTEL_TRACES_EXPORTER === 'none';
    const metricsOff = telemetryConfig.OTEL_METRICS_EXPORTER === 'none';
    const logsOff = telemetryConfig.OTEL_LOGS_EXPORTER === 'none';
    diag.debug(
      `[telemetry] OpenTelemetry SDK started for ${serviceName} → ` +
        `traces=${tracesOff ? 'none (recording, not exported)' : `${endpoint}/v1/traces`}, ` +
        `metrics=${metricsOff ? 'none' : telemetryConfig.OTEL_METRICS_EXPORTER}, ` +
        `logs=${logsOff ? 'none (stdout only)' : `${endpoint}/v1/logs`}`,
    );

    registerShutdownHooks();
  } catch (error) {
    // Never let telemetry take down the app. A misconfigured/unreachable
    // collector, or any wiring error, degrades to no-op tracing.
    diag.error(
      `[telemetry] failed to start OpenTelemetry SDK for ${serviceName}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** Flush and shut the SDK down; safe to call multiple times. */
export async function shutdownTelemetry(): Promise<void> {
  const sdk = sdkRef;
  if (!sdk) {
    return;
  }
  sdkRef = undefined;
  try {
    await sdk.shutdown();
  } catch (error) {
    diag.error(
      `[telemetry] error during SDK shutdown: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** Register process-exit hooks so buffered spans are flushed on shutdown. */
function registerShutdownHooks(): void {
  if (shutdownHooksRegistered) {
    return;
  }
  shutdownHooksRegistered = true;

  const onSignal = (signal: NodeJS.Signals): void => {
    void shutdownTelemetry().finally(() => {
      // Re-raise so the normal signal handling / exit still occurs.
      process.kill(process.pid, signal);
    });
  };

  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
  process.once('beforeExit', () => {
    void shutdownTelemetry();
  });
}

/**
 * Returns a tracer scoped to the initialized service. Safe to call before
 * {@link initTelemetry}; falls back to a default name and no-op spans.
 */
export function getTracer(): Tracer {
  return trace.getTracer(currentServiceName ?? 'landfall-service');
}
