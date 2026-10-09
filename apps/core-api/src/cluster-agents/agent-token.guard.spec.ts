// agent-token.guard.spec.ts: specs/20261003-020000-k8s-cluster-agent (S4). One uniform
// `401 {"error":"unauthorized"}` for every way a call can fail to authenticate, and the
// principal attached (with the tenant for the audit interceptor) when it does.
import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { PrismaService } from '@landfall/persistence';
import { AgentTokenGuard, type AgentRequest } from './agent-token.guard';
import { hashAgentToken } from './agent-token';

const mockResolve = jest.fn();
jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  resolveAgentTokenByHash: (...args: unknown[]) => mockResolve(...args),
}));

const TOKEN = `lfa_${'a'.repeat(40)}`;
const T = '11111111-1111-4111-8111-111111111111';

function ctx(headers: Record<string, string>): { context: ExecutionContext; req: AgentRequest } {
  const req: AgentRequest = { headers };
  return { context: { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext, req };
}

describe('AgentTokenGuard', () => {
  const guard = new AgentTokenGuard({} as PrismaService);
  beforeEach(() => mockResolve.mockReset());

  it('attaches the principal for a live token on its own connection', async () => {
    mockResolve.mockResolvedValue({ tenantId: T, integrationId: 'kubernetes', connectionId: 'prod-eu', tokenId: 't1' });
    const { context, req } = ctx({ authorization: `Bearer ${TOKEN}`, 'x-landfall-connection': 'prod-eu' });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(mockResolve).toHaveBeenCalledWith(expect.anything(), hashAgentToken(TOKEN));
    expect(req.agent).toEqual({ tenantId: T, integrationId: 'kubernetes', connectionId: 'prod-eu', tokenId: 't1' });
    expect(req.tenantId).toBe(T);
  });

  it.each([
    ['no header', {}, undefined],
    ['a malformed token', { authorization: 'Bearer lfa_nope', 'x-landfall-connection': 'prod-eu' }, undefined],
    ['no connection header', { authorization: `Bearer ${TOKEN}` }, undefined],
    ['an unknown or revoked token', { authorization: `Bearer ${TOKEN}`, 'x-landfall-connection': 'prod-eu' }, null],
    [
      'a token for another connection',
      { authorization: `Bearer ${TOKEN}`, 'x-landfall-connection': 'prod-eu' },
      { tenantId: T, integrationId: 'kubernetes', connectionId: 'staging', tokenId: 't1' },
    ],
  ])('%s is the same 401', async (_name, headers, resolved) => {
    mockResolve.mockResolvedValue(resolved ?? undefined);
    const err = await guard.canActivate(ctx(headers as Record<string, string>).context).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toEqual({ error: 'unauthorized' });
  });
});
