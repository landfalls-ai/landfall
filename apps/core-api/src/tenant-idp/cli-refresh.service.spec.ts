// cli-refresh.service.spec.ts — feature 104, T006/T007/T015/T020.
import { CliRefreshService } from './cli-refresh.service';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { hashRefreshToken } from './cli-refresh-token';
import { jwtVerify } from 'jose';

const NOW = new Date('2026-08-11T12:00:00.000Z');

function fakeConfig(
  overrides: Partial<{ cliRefreshTokenTtlSeconds: number; cliRefreshReuseGraceSeconds: number }> = {},
) {
  return {
    cliRefreshTokenTtlSeconds: overrides.cliRefreshTokenTtlSeconds ?? 2_592_000,
    cliRefreshReuseGraceSeconds: overrides.cliRefreshReuseGraceSeconds ?? 30,
    authSessionSecret: 'test-secret-for-cli-refresh-spec',
  } as any;
}

function fakeAudit() {
  return { record: jest.fn().mockResolvedValue(undefined) } as any;
}

function fakePrisma(chainRow: any, membershipOrg?: { sessionGeneration: number } | null) {
  const store = { current: chainRow };
  return {
    cliRefreshChain: {
      create: jest.fn().mockResolvedValue(undefined),
      findFirst: jest.fn((args: any) => {
        const where = args.where;
        if (where.refreshTokenHash && store.current?.refreshTokenHash === where.refreshTokenHash) {
          return Promise.resolve(store.current);
        }
        if (
          where.previousRefreshHash &&
          store.current?.previousRefreshHash === where.previousRefreshHash
        ) {
          return Promise.resolve(store.current);
        }
        return Promise.resolve(null);
      }),
      findUnique: jest.fn(() => Promise.resolve(store.current)),
      update: jest.fn((args: any) => {
        store.current = { ...store.current, ...args.data };
        return Promise.resolve(store.current);
      }),
      updateMany: jest.fn((args: any) => {
        if (store.current && store.current.id === args.where.id && !store.current.revokedAt) {
          store.current = { ...store.current, ...args.data };
        }
        return Promise.resolve({ count: 1 });
      }),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ email: 'a@example.com' }),
    },
    // withTenant/orgByTenantId are mocked at the module level below.
  } as any;
}

jest.mock('@landfall/persistence', () => ({
  orgByTenantId: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { orgByTenantId } = require('@landfall/persistence');

describe('CliRefreshService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    (orgByTenantId as jest.Mock).mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('mint() creates exactly one chain row and returns a prefixed token', async () => {
    const prisma = fakePrisma(null);
    const service = new CliRefreshService(
      prisma,
      fakeConfig(),
      new SessionIssuer(fakeConfig()),
      fakeAudit(),
    );

    const { refreshToken, expiresAt } = await service.mint({
      userId: 'user-1',
      tenantId: 'org-1',
      amr: 'pwd',
      sgen: 3,
    });

    expect(refreshToken).toMatch(/^lf_refresh_/);
    expect(prisma.cliRefreshChain.create).toHaveBeenCalledTimes(1);
    const data = prisma.cliRefreshChain.create.mock.calls[0][0].data;
    expect(data.tenantId).toBe('org-1');
    expect(data.sgen).toBe(3);
    expect(data.refreshTokenHash).toBe(hashRefreshToken(refreshToken));
    expect(expiresAt.getTime()).toBe(NOW.getTime() + 2_592_000_000);
  });

  it('mint() stores sgen as null for an unpinned chain', async () => {
    const prisma = fakePrisma(null);
    const service = new CliRefreshService(
      prisma,
      fakeConfig(),
      new SessionIssuer(fakeConfig()),
      fakeAudit(),
    );

    await service.mint({ userId: 'user-1', amr: 'pwd' });

    const data = prisma.cliRefreshChain.create.mock.calls[0][0].data;
    expect(data.tenantId).toBeNull();
    expect(data.sgen).toBeNull();
  });

  it('refresh() happy path: new access token carries the SAME amr/tid, refresh token rotates (FR-005)', async () => {
    const chain = {
      id: 'chain-1',
      userId: 'user-1',
      tenantId: 'org-1',
      amr: 'tenant_oidc',
      sgen: 2,
      refreshTokenHash: hashRefreshToken('lf_refresh_old'),
      previousRefreshHash: null,
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1_000_000),
    };
    const prisma = fakePrisma(chain);
    (orgByTenantId as jest.Mock).mockResolvedValue({ sessionGeneration: 2 });
    const config = fakeConfig();
    const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

    const result = await service.refresh('lf_refresh_old');

    expect(result).not.toBeNull();
    expect(result!.refreshToken).not.toBe('lf_refresh_old');
    const { payload } = await jwtVerify(
      result!.accessToken,
      new TextEncoder().encode(config.authSessionSecret),
    );
    expect(payload['amr']).toBe('tenant_oidc');
    expect(payload['tid']).toBe('org-1');
    expect(payload['sgen']).toBe(2);
  });

  it("refresh()'s returned expiresAt describes the ACCESS token (1h), never the refresh chain's own (30d)", async () => {
    // Bug fixed 2026-08-11, found live: the response reused the refresh
    // chain's freshly-computed 30-day expiresAt for BOTH the DB row and the
    // caller-facing field. A CLI trusting that field never refreshed again
    // until 30 days had passed, even though the JWT itself died in 1 hour —
    // every authenticated call silently broke an hour after every refresh.
    const chain = {
      id: 'chain-1',
      userId: 'user-1',
      tenantId: null,
      amr: 'pwd',
      sgen: null,
      refreshTokenHash: hashRefreshToken('lf_refresh_old'),
      previousRefreshHash: null,
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1_000_000),
    };
    const prisma = fakePrisma(chain);
    const config = fakeConfig();
    const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

    const result = await service.refresh('lf_refresh_old');

    expect(result).not.toBeNull();
    const returnedExpiresAt = new Date(result!.expiresAt).getTime();
    expect(returnedExpiresAt).toBe(NOW.getTime() + 3_600_000); // matches SESSION_TTL = '1h'
    expect(returnedExpiresAt).not.toBe(NOW.getTime() + 2_592_000_000); // NOT cliRefreshTokenTtlSeconds (30d)

    // The DB row's OWN expiresAt is correctly still the 30-day one — only
    // the caller-facing field was ever wrong.
    const updateData = prisma.cliRefreshChain.update.mock.calls[0][0].data;
    expect(updateData.expiresAt.getTime()).toBe(NOW.getTime() + 2_592_000_000);
  });

  it('refresh() rotates the hash and preserves the old one for reuse detection', async () => {
    const chain = {
      id: 'chain-1',
      userId: 'user-1',
      tenantId: null,
      amr: 'pwd',
      sgen: null,
      refreshTokenHash: hashRefreshToken('lf_refresh_old'),
      previousRefreshHash: null,
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1_000_000),
    };
    const prisma = fakePrisma(chain);
    const config = fakeConfig();
    const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

    await service.refresh('lf_refresh_old');

    const updateData = prisma.cliRefreshChain.update.mock.calls[0][0].data;
    expect(updateData.previousRefreshHash).toBe(hashRefreshToken('lf_refresh_old'));
    expect(updateData.refreshTokenHash).not.toBe(hashRefreshToken('lf_refresh_old'));
  });

  it('resolveRefreshToken: an unknown token resolves to null', async () => {
    const prisma = fakePrisma(null);
    const config = fakeConfig();
    const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

    expect(await service.resolveRefreshToken('lf_refresh_never-issued')).toBeNull();
  });

  it('resolveRefreshToken: a replayed (already-rotated-away-from) token is detected and revokes the whole chain', async () => {
    const chain = {
      id: 'chain-1',
      userId: 'user-1',
      tenantId: null,
      amr: 'pwd',
      sgen: null,
      refreshTokenHash: hashRefreshToken('lf_refresh_current'),
      previousRefreshHash: hashRefreshToken('lf_refresh_old'),
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1_000_000),
    };
    const prisma = fakePrisma(chain);
    const config = fakeConfig();
    const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

    const result = await service.resolveRefreshToken('lf_refresh_old');

    expect(result && 'reused' in result && result.reused).toBe(true);
    expect(prisma.cliRefreshChain.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 'chain-1', revokedAt: null }) }),
    );
  });

  describe('reuse grace window (2026-09-27: a reload mid-refresh revoked a real session)', () => {
    const rotatedChain = (rotatedMsAgo: number) => ({
      id: 'chain-1',
      userId: 'user-1',
      tenantId: null,
      amr: 'pwd',
      sgen: null,
      refreshTokenHash: hashRefreshToken('lf_refresh_current'),
      previousRefreshHash: hashRefreshToken('lf_refresh_old'),
      lastUsedAt: new Date(NOW.getTime() - rotatedMsAgo),
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1_000_000),
    });

    it('the token replaced 300ms ago is a retry: it rotates again and revokes nothing', async () => {
      const prisma = fakePrisma(rotatedChain(300));
      const config = fakeConfig();
      const audit = fakeAudit();
      const service = new CliRefreshService(prisma, config, new SessionIssuer(config), audit);

      const result = await service.refresh('lf_refresh_old');

      expect(result?.refreshToken).toMatch(/^lf_refresh_/);
      expect(prisma.cliRefreshChain.updateMany).not.toHaveBeenCalled();
      const update = prisma.cliRefreshChain.update.mock.calls[0][0];
      // Rotates from the chain's CURRENT token, so the replayed one is now unknown.
      expect(update.where).toEqual(
        expect.objectContaining({ id: 'chain-1', refreshTokenHash: hashRefreshToken('lf_refresh_current') }),
      );
      expect(update.data.previousRefreshHash).toBe(hashRefreshToken('lf_refresh_current'));
      expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ metadata: { retried: true } }));
    });

    it('the same replay after the window is still reuse, and revokes the chain', async () => {
      const prisma = fakePrisma(rotatedChain(31_000));
      const config = fakeConfig();
      const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

      expect(await service.refresh('lf_refresh_old')).toBeNull();
      expect(prisma.cliRefreshChain.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 'chain-1', revokedAt: null }) }),
      );
    });

    it('a window of 0 turns the grace off', async () => {
      const prisma = fakePrisma(rotatedChain(300));
      const config = fakeConfig({ cliRefreshReuseGraceSeconds: 0 });
      const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

      const result = await service.resolveRefreshToken('lf_refresh_old');
      expect(result && 'reused' in result && result.reused).toBe(true);
    });

    it('a refresh that loses the rotation race is refused rather than handed a dead pair', async () => {
      const prisma = fakePrisma(rotatedChain(60_000));
      prisma.cliRefreshChain.update.mockRejectedValueOnce(Object.assign(new Error('not found'), { code: 'P2025' }));
      const config = fakeConfig();
      const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

      expect(await service.refresh('lf_refresh_current')).toBeNull();
      expect(prisma.cliRefreshChain.updateMany).not.toHaveBeenCalled();
    });
  });

  it('refresh() with a pinned chain whose org sessionGeneration has advanced is refused AND revoked (FR-006)', async () => {
    const chain = {
      id: 'chain-1',
      userId: 'user-1',
      tenantId: 'org-1',
      amr: 'tenant_oidc',
      sgen: 1,
      refreshTokenHash: hashRefreshToken('lf_refresh_pinned'),
      previousRefreshHash: null,
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1_000_000),
    };
    const prisma = fakePrisma(chain);
    (orgByTenantId as jest.Mock).mockResolvedValue({ sessionGeneration: 2 }); // advanced past 1
    const config = fakeConfig();
    const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

    const result = await service.refresh('lf_refresh_pinned');

    expect(result).toBeNull();
    expect(prisma.cliRefreshChain.updateMany).toHaveBeenCalled();
  });

  it("refresh() with an UNPINNED chain never consults any organization's generation", async () => {
    const chain = {
      id: 'chain-1',
      userId: 'user-1',
      tenantId: null,
      amr: 'pwd',
      sgen: null,
      refreshTokenHash: hashRefreshToken('lf_refresh_unpinned'),
      previousRefreshHash: null,
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1_000_000),
    };
    const prisma = fakePrisma(chain);
    const config = fakeConfig();
    const service = new CliRefreshService(prisma, config, new SessionIssuer(config), fakeAudit());

    const result = await service.refresh('lf_refresh_unpinned');

    expect(result).not.toBeNull();
    expect(orgByTenantId).not.toHaveBeenCalled();
  });
});
