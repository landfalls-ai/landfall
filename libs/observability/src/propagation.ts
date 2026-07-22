import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';
import { getTracer } from './telemetry';

/**
 * Inject the ACTIVE trace context into an outgoing header map.
 *
 * Serialises `traceparent` (+ `tracestate` and `baggage` when present) into the
 * supplied headers using the globally-registered W3C propagator. Callers making
 * an inter-service HTTP request should merge the result onto their request
 * headers so the downstream Landfall service continues the SAME trace.
 *
 * This is the explicit, belt-and-suspenders counterpart to the automatic HTTP
 * instrumentation — use it for clients the auto-instrumentation cannot see, or
 * when you want propagation to be unambiguous in the code.
 *
 * @param headers a header map to mutate + return (defaults to a fresh object).
 */
export function injectTraceContext(
  headers: Record<string, string> = {},
): Record<string, string> {
  propagation.inject(context.active(), headers);
  return headers;
}

/**
 * Extract a W3C trace context from an incoming header map into an OTel
 * `Context`. Returns a context object suitable for `context.with(ctx, fn)`.
 * Primarily used by {@link TraceContextMiddleware}; exported for tests and
 * non-HTTP entrypoints (queue consumers, etc.).
 */
export function extractTraceContext(
  headers: Record<string, string | string[] | undefined>,
): ReturnType<typeof propagation.extract> {
  return propagation.extract(context.active(), headers);
}

/**
 * `fetch` wrapper that propagates trace context on inter-service HTTP calls.
 *
 * Starts a CLIENT span, injects `traceparent`/`tracestate`/`baggage` into the
 * request headers (so the callee links into this trace), records HTTP status
 * and errors on the span, and always ends the span. This is the helper Landfall
 * services should use for outbound HTTP so context propagation is guaranteed
 * even where auto-instrumentation is unavailable.
 */
export async function tracedFetch(
  url: string | URL,
  init: RequestInit = {},
): Promise<Response> {
  const tracer = getTracer();
  const method = (init.method ?? 'GET').toUpperCase();
  const target = typeof url === 'string' ? url : url.toString();

  const span = tracer.startSpan(`HTTP ${method}`, {
    kind: SpanKind.CLIENT,
    attributes: {
      'http.request.method': method,
      'url.full': target,
    },
  });

  // Run within the span's context so `injectTraceContext` picks up THIS span.
  return context.with(trace.setSpan(context.active(), span), async () => {
    const headers = injectTraceContext(
      headersToRecord(init.headers),
    );

    try {
      const response = await fetch(url, { ...init, headers });
      span.setAttribute('http.response.status_code', response.status);
      if (response.status >= 400) {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      return response;
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      });
      span.recordException(
        error instanceof Error ? error : new Error(String(error)),
      );
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Normalise the many shapes of `HeadersInit` into a plain string record. */
function headersToRecord(
  headers: RequestInit['headers'],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) {
    return out;
  }
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      out[key] = value;
    }
  } else {
    Object.assign(out, headers);
  }
  return out;
}

/**
 * Run `fn` inside a fresh span named `name`, ending it (and recording any
 * thrown error) automatically. Convenience for manual instrumentation of
 * meaningful business operations.
 */
export async function withSpan<T>(
  name: string,
  fn: () => Promise<T> | T,
): Promise<T> {
  const tracer = getTracer();
  const span = tracer.startSpan(name);
  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      return await fn();
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      });
      span.recordException(
        error instanceof Error ? error : new Error(String(error)),
      );
      throw error;
    } finally {
      span.end();
    }
  });
}
