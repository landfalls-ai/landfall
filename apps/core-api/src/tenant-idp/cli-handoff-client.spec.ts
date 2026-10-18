// cli-handoff-client.spec.ts: the handoff can say which app it is for (Landfall Edge), and
// that is a LABEL. The audit row carries it so the log can read "Signed in from Landfall
// Edge"; the allow-list keeps free text out of the row; and no session property depends on it.
import { CliHandoffController } from './cli-handoff.controller';
import { handoffClientOf } from './cli-handoff-client';
import { TenantAuthService } from './tenant-auth.service';

describe('handoffClientOf', () => {
  it('accepts the one client that names itself', () => {
    expect(handoffClientOf('edge')).toBe('edge');
  });

  it('drops anything else, so a caller cannot put free text into an audit row', () => {
    for (const value of ['cli', 'Edge', ' edge', 'edge ', '<b>edge</b>', '', 7, null, undefined, {}, ['edge']]) {
      expect(handoffClientOf(value)).toBeUndefined();
    }
  });
});

function buildController() {
  const mint = jest.fn().mockResolvedValue({ accessToken: 'a', refreshToken: 'r', orgSlug: 'acme', port: null });
  const auth = { mintCliSession: mint };
  const me = { resolveUserId: () => Promise.resolve('user-1') };
  const grants = {
    store: jest.fn().mockResolvedValue(undefined),
    redeem: jest.fn().mockResolvedValue({ userId: 'user-1', email: 'dana@acme.test', orgSlug: 'acme' }),
  };
  const analytics = { enabled: true, capture: jest.fn() };
  const controller = new CliHandoffController(auth as never, me as never, grants as never, analytics as never);
  const req = { user: { sub: 'user-1', email: 'dana@acme.test', issuer: 'native' } } as never;
  return { controller, mint, grants, req };
}

describe('CliHandoffController: the client label', () => {
  it('passes client "edge" from the browser handoff to the mint', async () => {
    const { controller, mint, req } = buildController();
    await controller.cliHandoff({ nonce: 'n-1', client: 'edge' }, req);
    expect(mint).toHaveBeenCalledWith(expect.objectContaining({ client: 'edge' }));
  });

  it('passes client "edge" from the poll to the mint', async () => {
    const { controller, mint } = buildController();
    await controller.pollCliHandoff({ nonce: 'n-1', client: 'edge' });
    expect(mint).toHaveBeenCalledWith(expect.objectContaining({ client: 'edge' }));
  });

  it('leaves the CLI as it was: no client, and a made-up one is dropped', async () => {
    const { controller, mint, req } = buildController();
    await controller.cliHandoff({ nonce: 'n-1', port: 43117 }, req);
    await controller.cliHandoff({ nonce: 'n-2', client: 'something else' }, req);
    await controller.pollCliHandoff({ nonce: 'n-3' });
    for (const call of mint.mock.calls) {
      expect((call[0] as { client?: string }).client).toBeUndefined();
    }
  });

  it('does not store the label on the grant, and changes nothing about the claims it redeems', async () => {
    const { controller, grants, req } = buildController();
    await controller.cliHandoff({ nonce: 'n-1', client: 'edge' }, req);
    const claims = grants.store.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(claims).not.toHaveProperty('client');
  });
});

describe('TenantAuthService.mintCliSession: the audit row', () => {
  function build() {
    const record = jest.fn().mockResolvedValue(undefined);
    const sessions = { signSession: jest.fn().mockResolvedValue('jwt') };
    const cliRefresh = { mint: jest.fn().mockResolvedValue({ refreshToken: 'refresh' }) };
    const none = {} as never;
    const service = new TenantAuthService(
      none, // prisma
      none, // config
      { record } as never, // audit
      none, // state
      none, // oidc
      none, // identities
      none, // providers
      sessions as never,
      none, // analytics
      cliRefresh as never,
    );
    return { service, record, sessions };
  }

  it('records client "edge" in the metadata when Edge says so', async () => {
    const { service, record } = build();
    await service.mintCliSession({ userId: 'u1', email: 'dana@acme.test', client: 'edge' });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.cli_handoff', metadata: { orgSlug: null, client: 'edge' } }),
    );
  });

  it('records no client for the CLI, which is what the log has always held', async () => {
    const { service, record } = build();
    await service.mintCliSession({ userId: 'u1', email: 'dana@acme.test' });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.cli_handoff', metadata: { orgSlug: null } }),
    );
  });

  it('mints the same session either way: the label reaches the audit row and nothing else', async () => {
    const { service, sessions } = build();
    const cli = await service.mintCliSession({ userId: 'u1', email: 'dana@acme.test', inheritedAmr: 'pwd' });
    const edge = await service.mintCliSession({ userId: 'u1', email: 'dana@acme.test', inheritedAmr: 'pwd', client: 'edge' });
    expect(sessions.signSession).toHaveBeenNthCalledWith(1, 'u1', 'dana@acme.test', { amr: 'pwd' });
    expect(sessions.signSession).toHaveBeenNthCalledWith(2, 'u1', 'dana@acme.test', { amr: 'pwd' });
    expect(Object.keys(edge).sort()).toEqual(Object.keys(cli).sort());
  });
});
