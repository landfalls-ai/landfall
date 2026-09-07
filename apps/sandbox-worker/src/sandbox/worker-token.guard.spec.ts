// worker-token.guard.spec.ts — pluggable-core T061: the core-api → worker bearer
// guard fails closed. Unit-level: the guard is handed a plain config object and a
// hand-rolled ExecutionContext, no DI graph.
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { bearerFrom, tokensMatch, WorkerTokenGuard } from './worker-token.guard';

function guardWith(workerToken: string): WorkerTokenGuard {
  return new WorkerTokenGuard({ widgetExecutor: { executor: 'sandbox-worker', workerUrl: 'http://worker', workerToken } });
}

function ctx(authorization?: string): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers: authorization ? { authorization } : {} }) }),
  } as unknown as ExecutionContext;
}

describe('WorkerTokenGuard', () => {
  it('fails closed: an empty configured token refuses even a caller presenting one (403)', () => {
    expect(() => guardWith('').canActivate(ctx('Bearer anything'))).toThrow(ForbiddenException);
  });

  it('refuses a missing Authorization header (403)', () => {
    expect(() => guardWith('secret-1').canActivate(ctx())).toThrow(ForbiddenException);
  });

  it('refuses a wrong token (403)', () => {
    expect(() => guardWith('secret-1').canActivate(ctx('Bearer secret-2'))).toThrow(ForbiddenException);
  });

  it('refuses a non-bearer scheme carrying the right value (403)', () => {
    expect(() => guardWith('secret-1').canActivate(ctx('Basic secret-1'))).toThrow(ForbiddenException);
  });

  it('allows the configured token', () => {
    expect(guardWith('secret-1').canActivate(ctx('Bearer secret-1'))).toBe(true);
    expect(guardWith('secret-1').canActivate(ctx('bearer secret-1'))).toBe(true);
  });

  it('bearerFrom parses the scheme and tokensMatch is length-safe', () => {
    expect(bearerFrom(undefined)).toBeUndefined();
    expect(bearerFrom('Bearer abc')).toBe('abc');
    expect(bearerFrom(['Bearer first', 'Bearer second'])).toBe('first');
    expect(tokensMatch('short', 'a-much-longer-token')).toBe(false);
    expect(tokensMatch('', '')).toBe(false);
    expect(tokensMatch('same', 'same')).toBe(true);
  });
});
