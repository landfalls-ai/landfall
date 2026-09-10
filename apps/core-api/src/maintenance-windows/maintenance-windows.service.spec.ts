// maintenance-windows.service.spec.ts — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230). CRUD validation (FR-003/FR-011), audit calls, and the two
// evaluator-backed methods (`isSuppressed`/`recordSuppressed`) every incident-creation path calls.
import type { PrismaService } from '@landfall/persistence';
import type { AuditService } from '@landfall/observability';

const TENANT = '00000000-0000-7000-8000-000000000001';
const SLUG = 'acme';
const ACTOR = '00000000-0000-7000-8000-0000000000aa';

interface WindowRow {
  id: string;
  tenantId: string;
  name: string;
  enabled: boolean;
  recurrenceKind: string;
  oneOffStartAt: Date | null;
  oneOffEndAt: Date | null;
  recurringDaysOfWeekUtc: number[];
  recurringStartMinuteUtc: number | null;
  recurringDurationMinutes: number | null;
  scopeSource: string | null;
  scopeServiceId: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

let windows: WindowRow[] = [];
let suppressed: Array<Record<string, unknown>> = [];
let nextId = 1;

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === SLUG ? TENANT : null)),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({
      maintenanceWindow: {
        create: async ({ data }: { data: Partial<WindowRow> }) => {
          const row: WindowRow = {
            id: `win-${nextId++}`,
            enabled: true,
            createdAt: new Date('2026-09-10T00:00:00Z'),
            ...data,
          } as WindowRow;
          windows.push(row);
          return row;
        },
        update: async ({ where, data }: { where: { id: string }; data: Partial<WindowRow> }) => {
          const idx = windows.findIndex((w) => w.id === where.id);
          windows[idx] = { ...windows[idx], ...data };
          return windows[idx];
        },
        delete: async ({ where }: { where: { id: string } }) => {
          windows = windows.filter((w) => w.id !== where.id);
        },
        findUnique: async ({ where }: { where: { id: string } }) => windows.find((w) => w.id === where.id) ?? null,
        findMany: async ({ where }: { where: { tenantId: string; enabled?: boolean } }) =>
          windows.filter((w) => w.tenantId === where.tenantId && (where.enabled === undefined || w.enabled === where.enabled)),
      },
      suppressedTrigger: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `sup-${nextId++}`, createdAt: new Date(), ...data };
          suppressed.push(row);
          return row;
        },
        findMany: async () => [...suppressed].reverse(),
      },
    }),
  ),
}));

import { MaintenanceWindowsService } from './maintenance-windows.service';

function makeService(): { service: MaintenanceWindowsService; audit: { record: jest.Mock } } {
  const audit = { record: jest.fn(async () => undefined) };
  const service = new MaintenanceWindowsService({} as PrismaService, audit as unknown as AuditService);
  return { service, audit };
}

beforeEach(() => {
  windows = [];
  suppressed = [];
  nextId = 1;
});

describe('MaintenanceWindowsService — CRUD validation (FR-003/FR-011)', () => {
  it('creates a valid one-off window and audits maintenance_window.created', async () => {
    const { service, audit } = makeService();
    const view = await service.create(SLUG, ACTOR, {
      name: 'Nightly staging deploy',
      scopeServiceId: 'staging-api',
      recurrenceKind: 'one_off',
      oneOffStartAt: '2026-09-11T02:00:00.000Z',
      oneOffEndAt: '2026-09-11T03:00:00.000Z',
    } as never);
    expect(view.id).toBeDefined();
    expect(view.name).toBe('Nightly staging deploy');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'maintenance_window.created', tenantId: TENANT }));
  });

  it('creates a valid recurring window', async () => {
    const { service } = makeService();
    const view = await service.create(SLUG, ACTOR, {
      name: 'Nightly staging deploy',
      scopeSource: 'datadog',
      recurrenceKind: 'recurring',
      recurringDaysOfWeekUtc: [0, 1, 2, 3, 4, 5, 6],
      recurringStartMinuteUtc: 120,
      recurringDurationMinutes: 60,
    } as never);
    expect(view.recurrenceKind).toBe('recurring');
  });

  it('rejects a window with neither scope field set (FR-003)', async () => {
    const { service } = makeService();
    await expect(
      service.create(SLUG, ACTOR, {
        name: 'no scope',
        recurrenceKind: 'one_off',
        oneOffStartAt: '2026-09-11T02:00:00.000Z',
        oneOffEndAt: '2026-09-11T03:00:00.000Z',
      } as never),
    ).rejects.toThrow();
  });

  it('rejects a one-off window with end before start (FR-011)', async () => {
    const { service } = makeService();
    await expect(
      service.create(SLUG, ACTOR, {
        name: 'bad span',
        scopeSource: 'datadog',
        recurrenceKind: 'one_off',
        oneOffStartAt: '2026-09-11T03:00:00.000Z',
        oneOffEndAt: '2026-09-11T02:00:00.000Z',
      } as never),
    ).rejects.toThrow();
  });

  it('rejects a recurring window missing recurring fields', async () => {
    const { service } = makeService();
    await expect(
      service.create(SLUG, ACTOR, {
        name: 'incomplete',
        scopeSource: 'datadog',
        recurrenceKind: 'recurring',
      } as never),
    ).rejects.toThrow();
  });

  it('an update that only changes the name re-validates against the MERGED object, not the raw patch alone', async () => {
    const { service } = makeService();
    const created = await service.create(SLUG, ACTOR, {
      name: 'original',
      scopeSource: 'datadog',
      recurrenceKind: 'recurring',
      recurringDaysOfWeekUtc: [1, 2, 3],
      recurringStartMinuteUtc: 60,
      recurringDurationMinutes: 30,
    } as never);
    const updated = await service.update(SLUG, created.id, ACTOR, { name: 'renamed' } as never);
    expect(updated.name).toBe('renamed');
    expect(updated.recurrenceKind).toBe('recurring');
  });

  it('deleting a window that does not exist for this tenant 404s', async () => {
    const { service } = makeService();
    await expect(service.remove(SLUG, 'does-not-exist', ACTOR)).rejects.toThrow();
  });
});

describe('MaintenanceWindowsService — isSuppressed / recordSuppressed', () => {
  it('a matching, active, enabled window is returned by isSuppressed', async () => {
    const { service } = makeService();
    const window = await service.create(SLUG, ACTOR, {
      name: 'active window',
      scopeServiceId: 'staging-api',
      recurrenceKind: 'one_off',
      oneOffStartAt: '2026-09-10T00:00:00.000Z',
      oneOffEndAt: '2026-09-12T00:00:00.000Z',
    } as never);
    const matched = await service.isSuppressed(TENANT, { source: 'datadog', entityId: 'staging-api' }, new Date('2026-09-11T00:00:00Z'));
    expect(matched).toEqual([window.id]);
  });

  it('a non-matching entity is not suppressed', async () => {
    const { service } = makeService();
    await service.create(SLUG, ACTOR, {
      name: 'active window',
      scopeServiceId: 'staging-api',
      recurrenceKind: 'one_off',
      oneOffStartAt: '2026-09-10T00:00:00.000Z',
      oneOffEndAt: '2026-09-12T00:00:00.000Z',
    } as never);
    const matched = await service.isSuppressed(TENANT, { source: 'datadog', entityId: 'prod-api' }, new Date('2026-09-11T00:00:00Z'));
    expect(matched).toEqual([]);
  });

  it('a disabled window never matches, even inside its span', async () => {
    const { service } = makeService();
    const window = await service.create(SLUG, ACTOR, {
      name: 'to be disabled',
      scopeServiceId: 'staging-api',
      recurrenceKind: 'one_off',
      oneOffStartAt: '2026-09-10T00:00:00.000Z',
      oneOffEndAt: '2026-09-12T00:00:00.000Z',
    } as never);
    await service.update(SLUG, window.id, ACTOR, { enabled: false } as never);
    const matched = await service.isSuppressed(TENANT, { source: 'datadog', entityId: 'staging-api' }, new Date('2026-09-11T00:00:00Z'));
    expect(matched).toEqual([]);
  });

  it('T038/US3 AC3: listActive returns EVERY currently-active window, not just one', async () => {
    const { service } = makeService();
    const now = new Date('2026-09-11T00:00:00Z');
    const a = await service.create(SLUG, ACTOR, {
      name: 'window A',
      scopeSource: 'datadog',
      recurrenceKind: 'one_off',
      oneOffStartAt: '2026-09-10T00:00:00.000Z',
      oneOffEndAt: '2026-09-12T00:00:00.000Z',
    } as never);
    const b = await service.create(SLUG, ACTOR, {
      name: 'window B',
      scopeServiceId: 'checkout',
      recurrenceKind: 'recurring',
      recurringDaysOfWeekUtc: [0, 1, 2, 3, 4, 5, 6],
      recurringStartMinuteUtc: 0,
      recurringDurationMinutes: 1440,
    } as never);
    // A third window, NOT active right now — must be excluded.
    await service.create(SLUG, ACTOR, {
      name: 'window C (inactive)',
      scopeSource: 'pagerduty',
      recurrenceKind: 'one_off',
      oneOffStartAt: '2026-01-01T00:00:00.000Z',
      oneOffEndAt: '2026-01-02T00:00:00.000Z',
    } as never);

    jest.useFakeTimers().setSystemTime(now);
    try {
      const active = await service.listActive(SLUG);
      expect(active.map((w) => w.id).sort()).toEqual([a.id, b.id].sort());
    } finally {
      jest.useRealTimers();
    }
  });

  it('recordSuppressed writes a SuppressedTrigger row and a trigger.suppressed audit entry', async () => {
    const { service, audit } = makeService();
    await service.recordSuppressed(TENANT, ['win-1'], {
      source: 'datadog',
      entityKind: 'service',
      entityId: 'staging-api',
      rawSummary: 'staging-api high latency',
      occurredAt: '2026-09-11T00:00:00.000Z',
    });
    expect(suppressed).toHaveLength(1);
    expect(suppressed[0]).toMatchObject({ matchedWindowIds: ['win-1'], source: 'datadog', entityId: 'staging-api' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'trigger.suppressed', actorType: 'system', tenantId: TENANT }));
  });
});
