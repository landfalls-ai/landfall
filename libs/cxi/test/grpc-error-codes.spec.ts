// grpc-error-codes.spec.ts — both directions of error-codes.ts's mapping
// table (data-model.md, research.md R4), asserted via `instanceof` — never
// `.name` string equality, which would pass against a shape-compatible-but-
// wrong class (H6, an Opus review finding against the conformance suite's
// own original error-identity check).
import { status as GrpcStatus } from '@grpc/grpc-js';
import {
  ContextDriverConflictError,
  ContextDriverNotFoundError,
  ContextDriverUnavailableError,
} from '../src/driver';
import { toGrpcStatus, fromGrpcFailure } from '../src/grpc/error-codes';

const SCOPE = { tenantId: 't-1', incidentId: 'i-1' };

describe('toGrpcStatus (server-side)', () => {
  it('maps ContextDriverConflictError to ABORTED', () => {
    const mapped = toGrpcStatus(new ContextDriverConflictError(SCOPE, 4));
    expect(mapped?.code).toBe(GrpcStatus.ABORTED);
  });

  it('maps ContextDriverNotFoundError to NOT_FOUND', () => {
    const mapped = toGrpcStatus(new ContextDriverNotFoundError(SCOPE));
    expect(mapped?.code).toBe(GrpcStatus.NOT_FOUND);
  });

  it('returns undefined for anything else — a genuine server error is never relabeled', () => {
    expect(toGrpcStatus(new Error('a real database outage'))).toBeUndefined();
    expect(toGrpcStatus(new TypeError('a real bug'))).toBeUndefined();
    expect(toGrpcStatus('not even an Error instance')).toBeUndefined();
  });
});

describe('fromGrpcFailure (client-side)', () => {
  it('maps ABORTED to ContextDriverConflictError, instanceof-checkable', () => {
    const err = fromGrpcFailure({ code: GrpcStatus.ABORTED, message: 'stale' }, SCOPE, 7);
    expect(err).toBeInstanceOf(ContextDriverConflictError);
    expect(err).not.toBeInstanceOf(ContextDriverNotFoundError);
    expect(err).not.toBeInstanceOf(ContextDriverUnavailableError);
  });

  it('maps NOT_FOUND to ContextDriverNotFoundError, instanceof-checkable', () => {
    const err = fromGrpcFailure({ code: GrpcStatus.NOT_FOUND, message: 'unknown' }, SCOPE);
    expect(err).toBeInstanceOf(ContextDriverNotFoundError);
    expect(err).not.toBeInstanceOf(ContextDriverConflictError);
  });

  it.each([GrpcStatus.UNAVAILABLE, GrpcStatus.DEADLINE_EXCEEDED, GrpcStatus.CANCELLED])(
    'maps gRPC code %i to ContextDriverUnavailableError',
    (code) => {
      const err = fromGrpcFailure({ code, message: 'transport trouble' }, SCOPE);
      expect(err).toBeInstanceOf(ContextDriverUnavailableError);
    },
  );

  it('maps a response with no gRPC status at all (a channel-level connect failure) to ContextDriverUnavailableError', () => {
    const err = fromGrpcFailure({ message: 'connect ECONNREFUSED' }, SCOPE);
    expect(err).toBeInstanceOf(ContextDriverUnavailableError);
  });

  it('maps every other code to a plain Error, never relabeled as one of the three driver-specific classes', () => {
    const err = fromGrpcFailure({ code: GrpcStatus.INTERNAL, message: 'a real server bug' }, SCOPE);
    expect(err).not.toBeInstanceOf(ContextDriverConflictError);
    expect(err).not.toBeInstanceOf(ContextDriverNotFoundError);
    expect(err).not.toBeInstanceOf(ContextDriverUnavailableError);
    expect(err.message).toBe('a real server bug');
  });

  it('reconstructs from the CALLER\'s own request arguments, not from anything read off the wire', () => {
    // Two different callers hitting the identical ABORTED code get an error
    // scoped/seq-stamped from what THEY asked for, not from response content.
    const errA = fromGrpcFailure({ code: GrpcStatus.ABORTED }, { tenantId: 't-a', incidentId: 'i-a' }, 1);
    const errB = fromGrpcFailure({ code: GrpcStatus.ABORTED }, { tenantId: 't-b', incidentId: 'i-b' }, 2);
    expect(errA.message).toContain('i-a');
    expect(errB.message).toContain('i-b');
  });
});
