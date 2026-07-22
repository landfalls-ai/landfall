import { Injectable, type NestMiddleware } from '@nestjs/common';
import { context } from '@opentelemetry/api';
import { extractTraceContext } from './propagation';

/** Minimal request shape we need — avoids a hard dependency on express types. */
interface RequestWithHeaders {
  headers: Record<string, string | string[] | undefined>;
}

/**
 * NestJS middleware that continues an inbound distributed trace.
 *
 * Extracts the W3C `traceparent`/`tracestate`/`baggage` headers from the
 * incoming request into the active OTel {@link context}, then runs the rest of
 * the request pipeline inside that context. Any span started downstream becomes
 * a child of the caller's span, linking this service's work into the SAME
 * distributed trace.
 *
 * The Node HTTP auto-instrumentation normally does this automatically; this
 * middleware is the explicit, robust fallback for services/paths that need
 * guaranteed extraction (e.g. custom servers or when auto-instrumentation is
 * selectively disabled).
 */
@Injectable()
export class TraceContextMiddleware implements NestMiddleware {
  use(req: RequestWithHeaders, _res: unknown, next: () => void): void {
    const ctx = extractTraceContext(req.headers);
    context.with(ctx, () => next());
  }
}
