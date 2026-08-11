// cli-handoff-grant.service.spec.ts — feature 105.
import { createHash } from 'node:crypto';
import { CliHandoffGrantService } from './cli-handoff-grant.service';

const NOW = new Date('2026-08-11T12:00:00.000Z');

function hashNonce(nonce: string): string {
  return createHash('sha256').update(nonce).digest('hex');
}

function fakePrisma(row: any) {
  const store = { current: row };
  return {
    cliHandoffGrant: {
      create: jest.fn((args: any) => {
        if (store.current) {
          const err: any = new Error('unique constraint');
          err.code = 'P2002';
          return Promise.reject(err);
        }
        store.current = { id: 'grant-1', consumedAt: null, ...args.data };
        return Promise.resolve(store.current);
      }),
      findUnique: jest.fn(() => Promise.resolve(store.current)),
      updateMany: jest.fn((args: any) => {
        const where = args.where;
        const matches =
          store.current &&
          store.current.nonceHash === where.nonceHash &&
          store.current.consumedAt === null &&
          store.current.expiresAt.getTime() > Date.now();
        if (matches) {
          store.current = { ...store.current, ...args.data };
          return Promise.resolve({ count: 1 });
        }
        return Promise.resolve({ count: 0 });
      }),
    },
  } as any;
}

describe('CliHandoffGrantService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it('store() writes a row keyed by the HASHED nonce, never the raw value', async () => {
    const prisma = fakePrisma(null);
    const service = new CliHandoffGrantService(prisma);

    await service.store('raw-nonce-abc', {
      userId: 'user-1',
      email: 'a@example.com',
      orgSlug: 'acme',
    });

    expect(prisma.cliHandoffGrant.create).toHaveBeenCalledTimes(1);
    const data = prisma.cliHandoffGrant.create.mock.calls[0][0].data;
    expect(data.nonceHash).toBe(hashNonce('raw-nonce-abc'));
    expect(data.nonceHash).not.toContain('raw-nonce-abc');
    expect(data.userId).toBe('user-1');
    expect(data.orgSlug).toBe('acme');
    expect(data.expiresAt.getTime()).toBe(NOW.getTime() + 5 * 60_000);
  });

  it('store() swallows a storage failure rather than throwing (best-effort — FR: never breaks the push flow)', async () => {
    const prisma = fakePrisma({
      nonceHash: hashNonce('dup'),
      expiresAt: new Date(NOW.getTime() + 60_000),
    });
    const service = new CliHandoffGrantService(prisma);

    await expect(
      service.store('dup', { userId: 'user-1', email: 'a@example.com', orgSlug: null }),
    ).resolves.toBeUndefined();
  });

  it('redeem() returns the stored claims for a valid, unconsumed, unexpired grant', async () => {
    const prisma = fakePrisma({
      nonceHash: hashNonce('good-nonce'),
      userId: 'user-1',
      email: 'a@example.com',
      orgSlug: 'acme',
      inheritedTid: 'org-1',
      inheritedAmr: 'pwd',
      expiresAt: new Date(NOW.getTime() + 60_000),
      consumedAt: null,
    });
    const service = new CliHandoffGrantService(prisma);

    const claims = await service.redeem('good-nonce');

    expect(claims).toEqual({
      userId: 'user-1',
      email: 'a@example.com',
      orgSlug: 'acme',
      inheritedTid: 'org-1',
      inheritedAmr: 'pwd',
    });
  });

  it('redeem() is SINGLE USE: a second redemption of the same nonce returns null', async () => {
    const prisma = fakePrisma({
      nonceHash: hashNonce('once-only'),
      userId: 'user-1',
      email: 'a@example.com',
      orgSlug: null,
      inheritedTid: null,
      inheritedAmr: null,
      expiresAt: new Date(NOW.getTime() + 60_000),
      consumedAt: null,
    });
    const service = new CliHandoffGrantService(prisma);

    const first = await service.redeem('once-only');
    const second = await service.redeem('once-only');

    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });

  it('redeem() refuses an expired grant', async () => {
    const prisma = fakePrisma({
      nonceHash: hashNonce('stale'),
      userId: 'user-1',
      email: 'a@example.com',
      orgSlug: null,
      expiresAt: new Date(NOW.getTime() - 1_000), // already past
      consumedAt: null,
    });
    const service = new CliHandoffGrantService(prisma);

    expect(await service.redeem('stale')).toBeNull();
  });

  it('redeem() refuses an unknown nonce', async () => {
    const prisma = fakePrisma(null);
    const service = new CliHandoffGrantService(prisma);

    expect(await service.redeem('never-issued')).toBeNull();
  });
});
