/**
 * Standalone verification that trace-context propagation round-trips (US9).
 *
 * Proves that `injectTraceContext` serialises the ACTIVE span into a
 * `traceparent` header, and that a downstream `propagation.extract` recovers a
 * span context carrying the SAME `traceId` — i.e. two services would join one
 * distributed trace.
 *
 * Run: pnpm exec ts-node libs/observability/scripts/verify-propagation.ts
 */
import { context, propagation, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import {
  CompositePropagator,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  extractTraceContext,
  injectTraceContext,
} from '../src/propagation';

// A real context manager so `context.with(...)` actually makes the span active
// (the auto-instrumentation SDK registers one; here we do it explicitly).
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());

// Register the same global propagator initTelemetry() installs.
propagation.setGlobalPropagator(
  new CompositePropagator({
    propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
  }),
);

// A real provider so spans have valid (non-zero) trace/span ids.
const provider = new BasicTracerProvider();
trace.setGlobalTracerProvider(provider);

const tracer = trace.getTracer('verify-propagation');
const span = tracer.startSpan('service-a:outbound-call');
const originalTraceId = span.spanContext().traceId;

// --- Service A: inject the active context onto outbound headers -------------
const headers = context.with(
  trace.setSpan(context.active(), span),
  () => injectTraceContext({ 'content-type': 'application/json' }),
);
span.end();

// --- Service B: extract from the received headers ---------------------------
const extractedCtx = extractTraceContext(headers);
const extractedTraceId = trace
  .getSpanContext(extractedCtx)
  ?.traceId;

// Also verify raw extract from ROOT_CONTEXT (a fresh process) works.
const rootExtractedTraceId = trace
  .getSpanContext(propagation.extract(ROOT_CONTEXT, headers))
  ?.traceId;

const traceparent = headers['traceparent'];
const ok =
  typeof traceparent === 'string' &&
  originalTraceId === extractedTraceId &&
  originalTraceId === rootExtractedTraceId;

console.log('traceparent header :', traceparent);
console.log('service A traceId  :', originalTraceId);
console.log('service B traceId  :', extractedTraceId);
console.log('root-ctx traceId   :', rootExtractedTraceId);
console.log(ok ? 'ROUND-TRIP OK: traceId preserved across services' : 'ROUND-TRIP FAILED');

process.exit(ok ? 0 : 1);
