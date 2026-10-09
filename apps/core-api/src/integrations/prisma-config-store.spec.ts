// prisma-config-store.spec.ts — unit spec for the pure pieces of the durable
// ConfigStore (feature 041, T011): the row ↔ port field mapping and the
// blank-secret filtering rule from the spec's Edge Cases. The Prisma/RLS/
// SecretsBackend-touching methods are covered by the Testcontainers +
// LocalStack integration spec (integration-config-durability.integration-spec.ts).
//
// feature 091 (GitHub issue #308, epic #307): the `describe('invalidation ...')`
// block below IS a unit-level test of the Prisma-touching `save()`/`remove()`
// methods, specifically because the senior design review's S1 finding (invalidate
// in `finally`, not only on success) needs a mid-write throw to be injectable —
// something the Testcontainers suite can't do deterministically. Uses the same
// `fakePrisma(tx)` mock shape already established at
// `apps/core-api/src/triggers/opsgenie-link.spec.ts`.
import { Logger } from '@nestjs/common';
import { effectiveSecrets, toStoredIntegration, PrismaConfigStore, type ConfigRow } from './prisma-config-store';
import type { StoredIntegrationWithSecrets } from '@landfall/integrations';
import type { CredentialCacheInvalidator } from './credential-cache-invalidator.token';

describe('toStoredIntegration (row -> port mapping)', () => {
  const baseRow: ConfigRow = {
    integrationId: 'slack',
    connectionId: 'default',
    label: null,
    configured: true,
    nonSecrets: { workspace: 'acme' },
    secretKeys: ['botToken'],
    secretRef: 'landfall/tenants/t1/integrations/slack',
    configuredAt: new Date('2026-07-29T10:00:00.000Z'),
    lastHealthCheckAt: new Date('2026-07-29T11:00:00.000Z'),
    lastHealthStatus: 'connected',
  };

  it('maps every field, converting timestamps to ISO strings', () => {
    expect(toStoredIntegration(baseRow)).toEqual({
      integrationId: 'slack',
      connectionId: 'default',
      configured: true,
      nonSecrets: { workspace: 'acme' },
      secretKeys: ['botToken'],
      configuredAt: '2026-07-29T10:00:00.000Z',
      lastHealthCheckAt: '2026-07-29T11:00:00.000Z',
      lastHealthStatus: 'connected',
    });
  });

  it('never carries secretRef or secret values into the port shape', () => {
    const mapped = toStoredIntegration(baseRow) as unknown as Record<string, unknown>;
    expect(mapped.secretRef).toBeUndefined();
    expect(mapped.secrets).toBeUndefined();
  });

  it('reports undefined health when never checked, not null', () => {
    const row: ConfigRow = { ...baseRow, lastHealthCheckAt: null, lastHealthStatus: null };
    const mapped = toStoredIntegration(row);
    expect(mapped.lastHealthCheckAt).toBeUndefined();
    expect(mapped.lastHealthStatus).toBeUndefined();
  });

  it('defaults a null nonSecrets column to an empty object', () => {
    const row: ConfigRow = { ...baseRow, nonSecrets: null };
    expect(toStoredIntegration(row).nonSecrets).toEqual({});
  });

  // specs/20261002-124029-practice-rooms: a connection scoped to one incident room.
  it('carries scopeIncidentId only when the row has one', () => {
    expect(toStoredIntegration({ ...baseRow, scopeIncidentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }).scopeIncidentId).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect('scopeIncidentId' in toStoredIntegration({ ...baseRow, scopeIncidentId: null })).toBe(false);
    expect('scopeIncidentId' in toStoredIntegration(baseRow)).toBe(false);
  });
});

describe('PrismaConfigStore and room-scoped connections (demo sandbox)', () => {
  const INCIDENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const row = (connectionId: string, scopeIncidentId: string | null): ConfigRow & { tenantId: string } => ({
    tenantId: '11111111-1111-4111-8111-111111111111',
    integrationId: 'aws',
    connectionId,
    label: null,
    configured: true,
    nonSecrets: {},
    secretKeys: [],
    secretRef: null,
    configuredAt: new Date('2026-10-02T10:00:00.000Z'),
    lastHealthCheckAt: null,
    lastHealthStatus: null,
    scopeIncidentId,
  });
  function scopedStore() {
    const rows = [row('default', null), row('demo-1', INCIDENT)];
    const findMany = jest.fn(async ({ where }: { where: { tenantId: string; scopeIncidentId: string | null } }) =>
      rows.filter((r) => r.tenantId === where.tenantId && r.scopeIncidentId === where.scopeIncidentId),
    );
    const upsert = jest.fn(async () => ({}));
    const tx = { $executeRaw: jest.fn(async () => 1), integrationConfig: { findMany, upsert, findUnique: jest.fn(async () => null) } };
    const prisma = { $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)) };
    const secrets = { put: jest.fn(async () => 'ref'), get: jest.fn(async () => ({})), delete: jest.fn(async () => undefined) };
    const store = new PrismaConfigStore(prisma as never, secrets as never, { integrationSecrets: { namePrefix: 'landfall' } } as never);
    return { store, findMany, upsert };
  }
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';

  it('list() asks for organization-level rows only (R1)', async () => {
    const { store, findMany } = scopedStore();
    expect((await store.list(TENANT_ID)).map((c) => c.connectionId)).toEqual(['default']);
    expect(findMany.mock.calls[0][0].where).toEqual({ tenantId: TENANT_ID, scopeIncidentId: null });
  });

  it('listScoped() returns the rows of that incident only', async () => {
    const { store } = scopedStore();
    expect((await store.listScoped(TENANT_ID, INCIDENT)).map((c) => [c.connectionId, c.scopeIncidentId])).toEqual([['demo-1', INCIDENT]]);
    expect(await store.listScoped(TENANT_ID, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).toEqual([]);
  });

  // Found by the signals-multi-connection integration suite on a real Postgres:
  // the column is a UUID, and an incident reference that is not one made Prisma
  // throw ("Error creating UUID"), a 500 for a caller that merely named a room
  // the wrong way. No room-scoped connection can belong to such a reference.
  it.each(['inc-1', '', 'ACME-12', 'not a uuid; drop table'])('listScoped() answers [] for %p without asking the database', async (ref) => {
    const { store, findMany } = scopedStore();
    expect(await store.listScoped(TENANT_ID, ref)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('save() writes a scope only when the entry states one, on create and on update', async () => {
    const { store, upsert } = scopedStore();
    const base: StoredIntegrationWithSecrets = { integrationId: 'aws', connectionId: 'c', configured: true, nonSecrets: {}, secretKeys: [], secrets: {}, configuredAt: '2026-10-02T10:00:00.000Z' };
    await store.save(TENANT_ID, base);
    const plain = (upsert.mock.calls[0] as unknown as [{ create: Record<string, unknown>; update: Record<string, unknown> }])[0];
    expect('scopeIncidentId' in plain.create).toBe(false);
    expect('scopeIncidentId' in plain.update).toBe(false);
    await store.save(TENANT_ID, { ...base, scopeIncidentId: INCIDENT });
    const scoped = (upsert.mock.calls[1] as unknown as [{ create: Record<string, unknown>; update: Record<string, unknown> }])[0];
    expect(scoped.create['scopeIncidentId']).toBe(INCIDENT);
    expect(scoped.update['scopeIncidentId']).toBe(INCIDENT);
  });
});

describe('effectiveSecrets (blank-value filtering, spec Edge Cases)', () => {
  it('keeps non-blank values, coerced to strings', () => {
    expect(effectiveSecrets({ apiKey: 'sk-123', count: 42 })).toEqual({ apiKey: 'sk-123', count: '42' });
  });

  it('drops undefined, null, empty-string and whitespace-only values', () => {
    expect(effectiveSecrets({ a: undefined, b: null, c: '', d: '   ', e: 'kept' })).toEqual({ e: 'kept' });
  });

  it('an all-blank input produces an empty object (no secret-manager entry)', () => {
    expect(effectiveSecrets({ a: '', b: '  ' })).toEqual({});
    expect(effectiveSecrets({})).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// feature 091 (GitHub issue #308, epic #307) — invalidation wiring on save()/
// remove(). Mock shape mirrors `apps/core-api/src/triggers/opsgenie-link.spec.ts`'s
// `fakePrisma(tx)`.
// ---------------------------------------------------------------------------

const TENANT = '11111111-1111-4111-8111-111111111111';

interface Row {
  secretRef: string | null;
}

/** A stand-in for the `integrationConfig` Prisma model, keyed the same way the
 * real composite unique index is. `$executeRaw` (the RLS GUC set by
 * `withTenant`) is a no-op — nothing here reads it back. */
function fakeTx(seed: Record<string, Row> = {}) {
  const rows = new Map(Object.entries(seed));
  const k = (tenantId: string, integrationId: string, connectionId: string) =>
    `${tenantId}|${integrationId}|${connectionId}`;
  return {
    $executeRaw: jest.fn(async () => 1),
    integrationConfig: {
      findUnique: jest.fn(
        async ({ where }: { where: { tenantId_integrationId_connectionId: { tenantId: string; integrationId: string; connectionId: string } } }) => {
          const { tenantId, integrationId, connectionId } = where.tenantId_integrationId_connectionId;
          return rows.get(k(tenantId, integrationId, connectionId)) ?? null;
        },
      ),
      upsert: jest.fn(
        async ({
          where,
          create,
        }: {
          where: { tenantId_integrationId_connectionId: { tenantId: string; integrationId: string; connectionId: string } };
          create: { secretRef: string | null };
        }) => {
          const { tenantId, integrationId, connectionId } = where.tenantId_integrationId_connectionId;
          const row = { secretRef: create.secretRef };
          rows.set(k(tenantId, integrationId, connectionId), row);
          return row;
        },
      ),
      deleteMany: jest.fn(
        async ({ where }: { where: { tenantId: string; integrationId: string; connectionId: string } }) => {
          rows.delete(k(where.tenantId, where.integrationId, where.connectionId));
          return { count: 1 };
        },
      ),
    },
  };
}

/** A `PrismaService` stand-in whose `$transaction` hands back `tx` — same
 * shape as `opsgenie-link.spec.ts`'s `fakePrisma`. */
function fakePrisma(tx: ReturnType<typeof fakeTx>) {
  return { $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)) };
}

function stubSecrets(overrides: Partial<{ put: jest.Mock; delete: jest.Mock }> = {}) {
  return {
    put: overrides.put ?? jest.fn(async () => 'landfall/tenants/t1/integrations/datadog'),
    get: jest.fn(async () => ({})),
    delete: overrides.delete ?? jest.fn(async () => undefined),
  };
}

const stubConfig = { integrationSecrets: { namePrefix: 'landfall' } };

function entry(over: Partial<StoredIntegrationWithSecrets> = {}): StoredIntegrationWithSecrets {
  return {
    integrationId: 'datadog',
    connectionId: 'default',
    configured: true,
    nonSecrets: {},
    secretKeys: ['apiKey'],
    secrets: { apiKey: 'k1' },
    configuredAt: '2026-09-11T00:00:00.000Z',
    ...over,
  };
}

function stubInvalidator(): CredentialCacheInvalidator & { invalidate: jest.Mock } {
  return { register: jest.fn(), invalidate: jest.fn() };
}

describe('invalidation on save()/remove() — feature 091', () => {
  it('save(): calls the invalidator with (tenantId, integrationId) after a successful upsert', async () => {
    const tx = fakeTx();
    const invalidator = stubInvalidator();
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never, invalidator);

    await store.save(TENANT, entry());

    expect(invalidator.invalidate).toHaveBeenCalledWith(TENANT, 'datadog');
  });

  it('remove(): calls the invalidator with (tenantId, integrationId) after a successful delete', async () => {
    const tx = fakeTx({ [`${TENANT}|datadog|default`]: { secretRef: 'ref-1' } });
    const invalidator = stubInvalidator();
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never, invalidator);

    await store.remove(TENANT, 'datadog', 'default');

    expect(invalidator.invalidate).toHaveBeenCalledWith(TENANT, 'datadog');
  });

  it('remove(): a connection that was never configured is a true no-op — the invalidator is never called (S1)', async () => {
    const tx = fakeTx(); // empty — nothing to remove
    const invalidator = stubInvalidator();
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never, invalidator);

    await store.remove(TENANT, 'datadog', 'default');

    expect(invalidator.invalidate).not.toHaveBeenCalled();
  });

  it('a throwing invalidator does not change save()\'s own outcome, and is not swallowed silently (FR-006)', async () => {
    const tx = fakeTx();
    const invalidator = stubInvalidator();
    invalidator.invalidate.mockImplementation(() => {
      throw new Error('boom');
    });
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never, invalidator);
    const logSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(store.save(TENANT, entry())).resolves.toBeUndefined();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('boom'));
    logSpy.mockRestore();
  });

  it('a throwing invalidator does not change remove()\'s own outcome (FR-006)', async () => {
    const tx = fakeTx({ [`${TENANT}|datadog|default`]: { secretRef: 'ref-1' } });
    const invalidator = stubInvalidator();
    invalidator.invalidate.mockImplementation(() => {
      throw new Error('boom');
    });
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never, invalidator);
    const logSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(store.remove(TENANT, 'datadog', 'default')).resolves.toBeUndefined();
    logSpy.mockRestore();
  });

  // senior design review S1: the secrets backend is mutated BEFORE the row
  // write; a row-write failure must still trigger invalidation.
  it('S1: save() still invalidates when the row upsert throws AFTER the secret put() already ran', async () => {
    const tx = fakeTx();
    tx.integrationConfig.upsert.mockRejectedValueOnce(new Error('row write failed'));
    const invalidator = stubInvalidator();
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never, invalidator);

    await expect(store.save(TENANT, entry())).rejects.toThrow('row write failed');
    // The write's own exception still propagates (it is NOT masked)...
    expect(invalidator.invalidate).toHaveBeenCalledWith(TENANT, 'datadog');
    // ...but invalidation still ran, because the secret was already written.
  });

  it('S1: remove() still invalidates when the row delete throws AFTER the secret delete() already ran', async () => {
    const tx = fakeTx({ [`${TENANT}|datadog|default`]: { secretRef: 'ref-1' } });
    tx.integrationConfig.deleteMany.mockRejectedValueOnce(new Error('row delete failed'));
    const invalidator = stubInvalidator();
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never, invalidator);

    await expect(store.remove(TENANT, 'datadog', 'default')).rejects.toThrow('row delete failed');
    expect(invalidator.invalidate).toHaveBeenCalledWith(TENANT, 'datadog');
  });

  it('save()/remove() behave exactly as before when constructed with the original 3 arguments (back-compat)', async () => {
    const tx = fakeTx();
    const store = new PrismaConfigStore(fakePrisma(tx) as never, stubSecrets() as never, stubConfig as never);

    await expect(store.save(TENANT, entry())).resolves.toBeUndefined();
    await expect(store.remove(TENANT, 'datadog', 'default')).resolves.toBeUndefined();
  });
});
