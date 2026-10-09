// find-element-by-keys.spec.ts — specs/20260921-112107-widget-resource-identity
// T010 (research.md R4). `PostgresArchitectureMapStore.findElementByKeys` is
// ONE `findMany` over `elementKey IN (...)`, active rows only, any element
// type, inside `withTenant` — the resource page passes both key forms
// (`[entity.id, normalizeElementKey(entity.id)]`) and takes the first match.
// No Nest DI container, `@landfall/persistence` module-mocked so `withTenant`
// hands the store a hand-built `tx`, matching heartbeats.service.spec.ts.
import type { PrismaService } from '@landfall/persistence';
import { PostgresArchitectureMapStore } from '../postgres-architecture-map-store';

const TENANT = '00000000-0000-4000-8000-000000000001';
const findMany = jest.fn();
const withTenant = jest.fn(async (_p: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
  fn({ architectureElement: { findMany } }),
);

jest.mock('@landfall/persistence', () => {
  const actual = jest.requireActual('@landfall/persistence');
  return {
    ...actual,
    PrismaService: class {},
    withTenant: (...args: unknown[]) => withTenant(...(args as [unknown, string, (tx: unknown) => unknown])),
  };
});

function row(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-09-21T10:00:00Z');
  return {
    id: 'el-1', tenantId: TENANT, elementType: 'external_dependency', externalKind: 'managed', elementKey: 'e123abc',
    title: 'CloudFront (checkout)', summary: 'edge for checkout', confidence: 'established', status: 'active', revision: 3,
    sourceIds: [], lastObservedAt: now, humanCorrected: false, createdByUserId: null, createdByName: null,
    createdAt: now, updatedAt: now, ...overrides,
  };
}

describe('PostgresArchitectureMapStore.findElementByKeys (T010)', () => {
  beforeEach(() => {
    findMany.mockReset();
    withTenant.mockClear();
  });

  it('queries active elements whose key is in the given list, tenant-scoped, and maps rows to ArchitectureElement', async () => {
    findMany.mockResolvedValueOnce([row()]);
    const store = new PostgresArchitectureMapStore({} as PrismaService);
    const out = await store.findElementByKeys(TENANT, ['E123ABC', 'e123abc']);
    expect(withTenant).toHaveBeenCalledTimes(1);
    expect(withTenant.mock.calls[0][1]).toBe(TENANT);
    expect(findMany).toHaveBeenCalledWith({ where: { tenantId: TENANT, elementKey: { in: ['E123ABC', 'e123abc'] }, status: 'active' } });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'el-1', elementType: 'external_dependency', elementKey: 'e123abc', title: 'CloudFront (checkout)', confidence: 'established', status: 'active' });
    expect(out[0].lastObservedAt).toBe('2026-09-21T10:00:00.000Z');
  });

  it('returns [] without a query when no keys are given', async () => {
    const store = new PostgresArchitectureMapStore({} as PrismaService);
    await expect(store.findElementByKeys(TENANT, [])).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
    expect(withTenant).not.toHaveBeenCalled();
  });
});
