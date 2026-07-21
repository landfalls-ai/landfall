import { diag, DiagConsoleLogger, DiagLogLevel, trace, Tracer } from '@opentelemetry/api';

let currentServiceName: string | undefined;

/**
 * Minimal OpenTelemetry bootstrap.
 *
 * This only touches the `@opentelemetry/api` surface: it registers a diagnostic
 * logger and records the service name so callers can obtain a named tracer via
 * {@link getTracer}. With no SDK / provider registered, the API returns no-op
 * tracers, so this is safe to call in any environment without extra deps.
 *
 * TODO (T083 / US9): Implement the full OpenTelemetry SDK export pipeline —
 * NodeSDK with a Resource carrying the service name, an OTLP exporter feeding
 * the OTel Collector, and onward fan-out to Prometheus (metrics), Grafana
 * (dashboards) and Tempo (traces). That work brings in the heavier
 * `@opentelemetry/sdk-node` / exporter packages which are intentionally NOT
 * required here.
 */
export function initTelemetry(serviceName: string): void {
  currentServiceName = serviceName;
  // Route OTel internal diagnostics through the console at a conservative level.
  diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR);
}

/**
 * Returns a tracer scoped to the initialized service. Safe to call before
 * {@link initTelemetry}; falls back to a default name.
 */
export function getTracer(): Tracer {
  return trace.getTracer(currentServiceName ?? 'situ-service');
}
