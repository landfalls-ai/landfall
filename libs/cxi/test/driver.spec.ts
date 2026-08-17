// driver.spec.ts — pure unit tests for the ContextDriver types/errors
// themselves (not a driver implementation — those are covered by the
// conformance suite). Confirms the error classes are distinguishable by
// `instanceof`/`.name`, never by message string (contracts doc's Errors
// section — a future out-of-process driver must not need to match today's
// exact text).
import { ContextDriverConflictError, ContextDriverNotFoundError } from '../src/driver';

const SCOPE = { tenantId: 't-1', incidentId: 'i-1' };

describe('ContextDriverConflictError / ContextDriverNotFoundError', () => {
  it('are distinguishable by name/instanceof, not message content', () => {
    const conflict = new ContextDriverConflictError(SCOPE, 4);
    const notFound = new ContextDriverNotFoundError(SCOPE);

    expect(conflict).toBeInstanceOf(Error);
    expect(conflict.name).toBe('ContextDriverConflictError');
    expect(notFound).toBeInstanceOf(Error);
    expect(notFound.name).toBe('ContextDriverNotFoundError');
    expect(conflict.name).not.toBe(notFound.name);
  });

  it('carries the scope/expectedSeq in the message for a human debugging it, without that being load-bearing for callers', () => {
    const conflict = new ContextDriverConflictError(SCOPE, 4);
    expect(conflict.message).toContain('i-1');
    expect(conflict.message).toContain('4');
  });
});
