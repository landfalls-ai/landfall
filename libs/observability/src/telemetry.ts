import {
  diag,
  DiagConsoleLogger,
  DiagLogLevel,
  trace,
  Tracer,
} from '@opentelemetry/api';

let currentServiceName: string | undefined;
let sdkRef: import('@opentelemetry/sdk-node').NodeSDK | undefined;
let shutdownHooksRegistered = false;

/**
 * Default OTLP/HTTP collector endpoint (base URL). The trace signal is exported
 * to `${endpoint}/v1/traces`. Mirrors `OTEL_EXPORTER_OTLP_ENDPOINT` in
 * `.env.example` and the `@landfall/config` schema.
 */
const DEFAULT_OTLP_ENDPOINT = 'http://localhost:4318';

/** True when telemetry is explicitly disabled via `OTEL_SDK_DISABLED=true`. */
function isDisabled(): boolean {
  return String(process.env.OTEL_SDK_DISABLED ?? '').toLowerCase() === 'true';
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
    const { getNodeAutoInstrumentations } =
      require('@opentelemetry/auto-instrumentations-node') as typeof import('@opentelemetry/auto-instrumentations-node');
    const { OTLPTraceExporter } =
      require('@opentelemetry/exporter-trace-otlp-http') as typeof import('@opentelemetry/exporter-trace-otlp-http');
    const { resourceFromAttributes } =
      require('@opentelemetry/resources') as typeof import('@opentelemetry/resources');
    const { ATTR_SERVICE_NAME } =
      require('@opentelemetry/semantic-conventions') as typeof import('@opentelemetry/semantic-conventions');
    const {
      CompositePropagator,
      W3CTraceContextPropagator,
      W3CBaggagePropagator,
    } = require('@opentelemetry/core') as typeof import('@opentelemetry/core');

    const endpoint = (
      process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? DEFAULT_OTLP_ENDPOINT
    ).replace(/\/+$/, '');

    const sdk = new NodeSDK({
      resource: resourceFromAttributes({
        [ATTR_SERVICE_NAME]: serviceName,
      }),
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
      ...(String(process.env.OTEL_TRACES_EXPORTER ?? '').toLowerCase() === 'none'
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
      instrumentations: [getNodeAutoInstrumentations()],
    });

    sdk.start();
    sdkRef = sdk;
    const tracesOff = String(process.env.OTEL_TRACES_EXPORTER ?? '').toLowerCase() === 'none';
    const metricsOff = String(process.env.OTEL_METRICS_EXPORTER ?? '').toLowerCase() === 'none';
    diag.debug(
      `[telemetry] OpenTelemetry SDK started for ${serviceName} → ` +
        `traces=${tracesOff ? 'none (recording, not exported)' : `${endpoint}/v1/traces`}, ` +
        `metrics=${metricsOff ? 'none' : 'otlp'}`,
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
