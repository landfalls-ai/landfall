// api-key-verifier.spec.ts — feature 102, T006.
//
// `withTenant` is mocked to just run its callback against the same fake
// client — this spec is infrastructure-free by design (no real Postgres),
// consistent with how this codebase's other pure-logic specs stay unit-level
// and leave tenant-isolation proof to the Testcontainers integration suite.
jest.mock('@landfall/persistence', () => ({
  withTenant: (prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) => fn(prisma),
}));

import { verifyApiKey } from './api-key-verifier';
import { API_KEY_PREFIX, hashApiKey } from './api-key-crypto';

describe('verifyApiKey', () => {
  const tenantId = 'org-1';
  const userId = 'user-1';
  const rawKey = `${API_KEY_PREFIX}${'a'.repeat(64)}`;

  function fakePrisma(overrides: { key?: unknown; membershipStatus?: string | null }) {
    return {
      apiKey: {
        findUnique: jest.fn().mockResolvedValue(overrides.key ?? null),
        update: jest.fn().mockResolvedValue(undefined),
      },
      membership: {
        findFirst: jest
          .fn()
          .mockResolvedValue(
            overrides.membershipStatus == null ? null : { status: overrides.membershipStatus },
          ),
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
  }

  it('returns a Principal for a valid, active key', async () => {
    const prisma = fakePrisma({
      key: {
        id: 'key-1',
        tenantId,
        userId,
        revokedAt: null,
        keyHash: hashApiKey(rawKey),
        user: { email: 'a@example.com', displayName: 'A' },
      },
      membershipStatus: 'active',
    });

    const result = await verifyApiKey(rawKey, prisma);

    expect(result).toMatchObject({
      sub: userId,
      email: 'a@example.com',
      kind: 'member',
      issuer: 'api-key',
      tid: tenantId,
      amr: 'api_key',
    });
    // Best-effort lastUsedAt write, fire-and-forget (not awaited by the caller).
    expect(prisma.apiKey.update).toHaveBeenCalledWith({
      where: { id: 'key-1' },
      data: { lastUsedAt: expect.any(Date) },
    });
  });

  it('refuses a string with the wrong prefix without ever querying the database', async () => {
    const prisma = fakePrisma({});
    const result = await verifyApiKey('not-a-key-at-all', prisma);
    expect(result).toBeNull();
    expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
  });

  it('refuses when the hash matches nothing', async () => {
    const prisma = fakePrisma({ key: null });
    const result = await verifyApiKey(rawKey, prisma);
    expect(result).toBeNull();
  });

  it('refuses a revoked key — same null shape as no match', async () => {
    const prisma = fakePrisma({
      key: {
        id: 'key-1',
        tenantId,
        userId,
        revokedAt: new Date(),
        keyHash: hashApiKey(rawKey),
        user: { email: 'a@example.com', displayName: null },
      },
    });
    const result = await verifyApiKey(rawKey, prisma);
    expect(result).toBeNull();
  });

  it('refuses when the owner is no longer an active member (FR-008) — same null shape', async () => {
    const prisma = fakePrisma({
      key: {
        id: 'key-1',
        tenantId,
        userId,
        revokedAt: null,
        keyHash: hashApiKey(rawKey),
        user: { email: 'a@example.com', displayName: null },
      },
      membershipStatus: 'suspended',
    });
    const result = await verifyApiKey(rawKey, prisma);
    expect(result).toBeNull();
  });
});
