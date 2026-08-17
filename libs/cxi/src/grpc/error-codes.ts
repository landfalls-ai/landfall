// error-codes.ts — the ContextDriver error <-> gRPC status mapping
// (data-model.md, research.md R4 — corrected post-Opus-review from a first
// draft that mapped every non-Conflict/NotFound code to "Unavailable,"
// mislabeling a genuine server-side failure as a transport failure, and that
// planned to reconstruct errors from a JSON blob in the gRPC status `details`
// field — which does not exist; `details` is the plain message string).
//
// Shared verbatim by both sides: the server's ContextDriverGrpcController
// uses `toGrpcStatus` to turn a caught driver error into the right
// RpcException; the client's GrpcContextDriver uses `fromGrpcFailure` to turn
// a caught gRPC failure back into the right ContextDriver error class —
// reconstructed from the CALLER'S OWN already-known request arguments
// (scope, expectedSeq), never from anything read off the wire beyond the
// status code itself.
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ContextDriverConflictError, ContextDriverNotFoundError, ContextDriverUnavailableError } from '../driver';
import type { ContextScope } from '../types';

/** The subset of a gRPC ServiceError this module actually reads. */
export interface GrpcFailure {
  readonly code?: number;
  readonly message?: string;
}

/**
 * Server-side: map a caught driver error to the gRPC status it should
 * surface as. Only the two driver-specific error classes get a specific
 * code — anything else is returned as `undefined`, telling the caller (the
 * controller) to let the error propagate unmapped, so a genuine server-side
 * failure (a DB outage, a bug) is never relabeled as one of these two
 * conditions the client would otherwise wrongly treat as "retry" or "not
 * found."
 */
export function toGrpcStatus(err: unknown): { code: number; message: string } | undefined {
  if (err instanceof ContextDriverConflictError) return { code: GrpcStatus.ABORTED, message: err.message };
  if (err instanceof ContextDriverNotFoundError) return { code: GrpcStatus.NOT_FOUND, message: err.message };
  return undefined;
}

/** The gRPC codes this module treats as "the driver could not be reached at
 * all" (research.md R4) — never a code the driver could have chosen itself,
 * since ContextDriver methods never throw ContextDriverUnavailableError
 * in-process. */
const UNAVAILABLE_CODES: ReadonlySet<number> = new Set([
  GrpcStatus.UNAVAILABLE,
  GrpcStatus.DEADLINE_EXCEEDED,
  GrpcStatus.CANCELLED,
]);

/**
 * Client-side: map a caught gRPC failure back to the correct ContextDriver
 * error class, reconstructed from the caller's own request arguments —
 * `scope` and (for a conditional append) `expectedSeq`. A `code` outside the
 * three cases below is deliberately NOT relabeled: it is re-thrown as a
 * plain `Error` carrying the server's message, unchanged in shape from how
 * PostgresContextDriver already lets a genuine non-driver-specific failure
 * propagate — the request WAS evaluated, so calling it "unavailable" would
 * be wrong.
 */
export function fromGrpcFailure(failure: GrpcFailure, scope: ContextScope, expectedSeq?: number): Error {
  if (failure.code === GrpcStatus.ABORTED) return new ContextDriverConflictError(scope, expectedSeq ?? -1);
  if (failure.code === GrpcStatus.NOT_FOUND) return new ContextDriverNotFoundError(scope);
  if (failure.code === undefined || UNAVAILABLE_CODES.has(failure.code)) {
    return new ContextDriverUnavailableError(scope, failure.message ? new Error(failure.message) : undefined);
  }
  return new Error(failure.message ?? 'gRPC context driver call failed');
}
