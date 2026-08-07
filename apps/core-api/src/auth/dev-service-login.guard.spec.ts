// dev-service-login.guard.spec.ts — issue #306.
//
// Unit coverage for the parts that don't need a real HTTP stack: fail-closed
// on an unconfigured (empty) token, rejection on a wrong/missing token,
// rejection on a non-allow-listed email, and success only when both checks
// pass. The uniform rejection body is asserted here too — every failure mode
// must be indistinguishable from every other one.
import type { ExecutionContext } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';
import type { AppConfigService } from '@landfall/config';
import { DEV_SERVICE_LOGIN_REJECTED, DevServiceLoginGuard } from './dev-service-login.guard';

const TOKEN = 'sh4red-service-token-value';
const ALLOWED_EMAIL = 'jhonny@landfalls.ai';

function contextFor(headers: Record<string, string>, body: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers, body }),
    }),
  } as unknown as ExecutionContext;
}

function configWith(overrides: Partial<{ token: string; allowedEmails: string[] }>): AppConfigService {
  return {
    devServiceLogin: {
      token: TOKEN,
      allowedEmails: [ALLOWED_EMAIL],
      ...overrides,
    },
  } as unknown as AppConfigService;
}

describe('DevServiceLoginGuard (issue #306)', () => {
  it('allows a request with the correct token and an allow-listed email', () => {
    const guard = new DevServiceLoginGuard(configWith({}));
    const ctx = contextFor({ 'x-service-token': TOKEN }, { email: ALLOWED_EMAIL });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('is case-insensitive on the allow-listed email', () => {
    const guard = new DevServiceLoginGuard(configWith({}));
    const ctx = contextFor({ 'x-service-token': TOKEN }, { email: ALLOWED_EMAIL.toUpperCase() });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('rejects a missing token header with the uniform body', () => {
    const guard = new DevServiceLoginGuard(configWith({}));
    const ctx = contextFor({}, { email: ALLOWED_EMAIL });
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
    try {
      guard.canActivate(ctx);
    } catch (error) {
      expect((error as UnauthorizedException).getResponse()).toEqual(DEV_SERVICE_LOGIN_REJECTED);
    }
  });

  it('rejects a wrong token with the SAME uniform body as a missing token', () => {
    const guard = new DevServiceLoginGuard(configWith({}));
    const ctx = contextFor({ 'x-service-token': 'not-the-token' }, { email: ALLOWED_EMAIL });
    try {
      guard.canActivate(ctx);
      throw new Error('expected canActivate to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect((error as UnauthorizedException).getResponse()).toEqual(DEV_SERVICE_LOGIN_REJECTED);
    }
  });

  it('rejects a correct token but a non-allow-listed email with the SAME uniform body', () => {
    const guard = new DevServiceLoginGuard(configWith({}));
    const ctx = contextFor({ 'x-service-token': TOKEN }, { email: 'not-allow-listed@example.com' });
    try {
      guard.canActivate(ctx);
      throw new Error('expected canActivate to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect((error as UnauthorizedException).getResponse()).toEqual(DEV_SERVICE_LOGIN_REJECTED);
    }
  });

  it('fails closed when the configured token is empty (unconfigured) — never treated as a match', () => {
    const guard = new DevServiceLoginGuard(configWith({ token: '' }));
    const ctx = contextFor({ 'x-service-token': '' }, { email: ALLOWED_EMAIL });
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('rejects a missing/non-string email body', () => {
    const guard = new DevServiceLoginGuard(configWith({}));
    const ctx = contextFor({ 'x-service-token': TOKEN }, {});
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });
});
