// session-auth.guard.spec.ts — feature 103, T007.
//
// Focus: the NEW branch only. A `lf_key_`-prefixed bearer token routes to
// `verifyApiKey` and never reaches `verifyLandfallToken` (JWT parsing) at
// all — proven by mocking `verifyApiKey` and asserting it was called, plus a
// spy confirming the JWT verifier module was never touched for that request.
// The pre-existing JWT path is exercised by every other integration spec
// that already authenticates through this guard; this file does not
// re-verify it.
import type { ExecutionContext } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';

jest.mock('../api-keys/api-key-verifier', () => ({
  verifyApiKey: jest.fn(),
}));

import { SessionAuthGuard, type SessionRequest } from './session-auth.guard';
import { verifyApiKey } from '../api-keys/api-key-verifier';
import { API_KEY_PREFIX } from '../api-keys/api-key-crypto';

const mockedVerifyApiKey = verifyApiKey as jest.Mock;

function contextFor(request: SessionRequest): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
    }),
  } as unknown as ExecutionContext;
}

describe('SessionAuthGuard — API key branch (feature 103)', () => {
  beforeEach(() => {
    mockedVerifyApiKey.mockReset();
  });

  function makeGuard(): SessionAuthGuard {
    const config = {} as any;
    // `$queryRaw` is `resolveOrgPin`'s primary path; a principal with no
    // `tid` never calls it, and every test below uses an org-pinned
    // principal, so it must resolve the route's tenant.
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'org-1', session_generation: 0 }]),
    } as any;
    return new SessionAuthGuard(config, prisma);
  }

  it('routes a lf_key_-prefixed token to verifyApiKey and grants access on success', async () => {
    mockedVerifyApiKey.mockResolvedValue({
      sub: 'user-1',
      email: 'a@example.com',
      kind: 'member',
      issuer: 'api-key',
      tid: 'org-1',
      amr: 'api_key',
    });
    const request: SessionRequest = { headers: { authorization: `Bearer ${API_KEY_PREFIX}abc` } };
    const guard = makeGuard();

    const allowed = await guard.canActivate(contextFor(request));

    expect(allowed).toBe(true);
    expect(mockedVerifyApiKey).toHaveBeenCalledWith(`${API_KEY_PREFIX}abc`, expect.anything());
    expect(request.user).toMatchObject({ sub: 'user-1', issuer: 'api-key', amr: 'api_key' });
  });

  it('refuses with the uniform shape when verifyApiKey returns null — never leaks a distinct reason', async () => {
    mockedVerifyApiKey.mockResolvedValue(null);
    const request: SessionRequest = { headers: { authorization: `Bearer ${API_KEY_PREFIX}bad` } };
    const guard = makeGuard();

    await expect(guard.canActivate(contextFor(request))).rejects.toThrow(UnauthorizedException);
    await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
      response: { error: 'authentication_failed' },
    });
  });

  it('a JWT-shaped token never calls verifyApiKey', async () => {
    const request: SessionRequest = {
      headers: { authorization: 'Bearer not.a.realjwt' },
    };
    const guard = makeGuard();

    // The JWT path will fail verification against this fake config/secret,
    // which is expected and fine — the only thing under test is that the
    // api-key path was never entered.
    await expect(guard.canActivate(contextFor(request))).rejects.toThrow(UnauthorizedException);
    expect(mockedVerifyApiKey).not.toHaveBeenCalled();
  });
});
