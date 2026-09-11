// heartbeats.service.spec.ts — specs/066-tenant-heartbeats (epic #199, story #224). Registration
// validation (interval/grace/name bounds, FR-012), duplicate rejection (FR-002), idempotent ping
// recording (FR-010), and the unconditional recovery-hook call (specs/067-heartbeat-sweep,
// research.md R3).
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AuditService } from '@landfall/observability';
import type { TriggersService } from '../triggers/triggers.service';

const TENANT = '00000000-0000-7000-8000-000000000001';
const SLUG = 'acme';
const ACTOR = '00000000-0000-7000-8000-0000000000aa';

interface HeartbeatRow {
  id: string;
  tenantId: string;
  name: string;
  expectedIntervalSeconds: number;
  graceSeconds: number;
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

let rows: HeartbeatRow[] = [];
let nextId = 1;

jest.mock('@landfall/persistence', () => {
  const actual = jest.requireActual('@landfall/persistence');
  return {
    ...actual,
    PrismaService: class {},
    resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === SLUG ? TENANT : null)),
    withTenant: jest.fn(async (_p: unknown, tenantId: string, fn: (tx: unknown) => unknown) =>
      fn({
        heartbeat: {
          create: async ({ data }: { data: Partial<HeartbeatRow> }) => {
            if (rows.some((r) => r.tenantId === data.tenantId && r.name === data.name)) {
              // A REAL PrismaClientKnownRequestError (code P2002) — the service's own catch
              // block narrows via `instanceof Prisma.PrismaClientKnownRequestError`, which a
              // hand-rolled Error subclass would never satisfy.
              throw new actual.Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
                code: 'P2002',
                clientVersion: 'test',
              });
            }
            const row: HeartbeatRow = {
              id: `hb-${nextId++}`,
              lastSeenAt: null,
              createdAt: new Date('2026-09-11T00:00:00Z'),
              updatedAt: new Date('2026-09-11T00:00:00Z'),
              ...data,
            } as HeartbeatRow;
            rows.push(row);
            return row;
          },
          update: async ({ where, data }: { where: { id: string }; data: Partial<HeartbeatRow> }) => {
            const idx = rows.findIndex((r) => r.id === where.id);
            rows[idx] = { ...rows[idx], ...data };
            return rows[idx];
          },
          delete: async ({ where }: { where: { id: string } }) => {
            rows = rows.filter((r) => r.id !== where.id);
          },
          findUnique: async ({ where }: { where: { tenantId_name: { tenantId: string; name: string } } }) =>
            rows.find((r) => r.tenantId === where.tenantId_name.tenantId && r.name === where.tenantId_name.name) ?? null,
          findMany: async ({ where }: { where: { tenantId: string } }) => rows.filter((r) => r.tenantId === where.tenantId),
        },
        // Mirrors the exact positional shape `recordPing`'s own template produces:
        // `UPDATE "heartbeats" SET "last_seen_at" = ${now}, "updated_at" = ${now}
        //  WHERE "tenant_id" = ${tenantId}::uuid AND "name" = ${name} RETURNING *`
        $queryRaw: async (_strings: TemplateStringsArray, now: Date, _now2: Date, qTenantId: string, name: string) => {
          const idx = rows.findIndex((r) => r.tenantId === qTenantId && r.name === name);
          if (idx === -1) return [];
          rows[idx] = { ...rows[idx], lastSeenAt: now, updatedAt: now };
          return [rows[idx]];
        },
      }),
    ),
  };
});

import { HeartbeatCreateSchema } from '@landfall/contracts';
import { HeartbeatsService } from './heartbeats.service';

function makeService(triggers?: Partial<TriggersService>): HeartbeatsService {
  const audit: AuditService = { record: jest.fn() } as unknown as AuditService;
  return new HeartbeatsService({} as never, audit, triggers as TriggersService);
}

describe('HeartbeatsService — registration validation (FR-012)', () => {
  it('accepts a valid registration', () => {
    expect(() => HeartbeatCreateSchema.parse({ name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 })).not.toThrow();
  });

  it('rejects a non-positive interval', () => {
    expect(() => HeartbeatCreateSchema.parse({ name: 'x', expectedIntervalSeconds: 0, graceSeconds: 0 })).toThrow();
    expect(() => HeartbeatCreateSchema.parse({ name: 'x', expectedIntervalSeconds: -1, graceSeconds: 0 })).toThrow();
  });

  it('rejects a negative grace period', () => {
    expect(() => HeartbeatCreateSchema.parse({ name: 'x', expectedIntervalSeconds: 60, graceSeconds: -1 })).toThrow();
  });

  it('accepts a zero grace period', () => {
    expect(() => HeartbeatCreateSchema.parse({ name: 'x', expectedIntervalSeconds: 60, graceSeconds: 0 })).not.toThrow();
  });

  it('rejects an empty name', () => {
    expect(() => HeartbeatCreateSchema.parse({ name: '', expectedIntervalSeconds: 60, graceSeconds: 0 })).toThrow();
  });

  it('rejects a name over the bound', () => {
    expect(() => HeartbeatCreateSchema.parse({ name: 'x'.repeat(256), expectedIntervalSeconds: 60, graceSeconds: 0 })).toThrow();
  });
});

describe('HeartbeatsService — CRUD + FR-002 duplicate rejection', () => {
  beforeEach(() => {
    rows = [];
    nextId = 1;
  });

  it('creates a heartbeat, visible in list with lastSeenAt: null', async () => {
    const service = makeService();
    const created = await service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 });
    expect(created.lastSeenAt).toBeNull();
    const list = await service.list(SLUG);
    expect(list.map((h) => h.name)).toEqual(['nightly-backup']);
  });

  it('rejects a duplicate name for the same tenant (FR-002) — no second row', async () => {
    const service = makeService();
    await service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 });
    await expect(service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 60, graceSeconds: 0 })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(rows).toHaveLength(1);
  });

  it('findOne throws NotFoundException for an unregistered name', async () => {
    const service = makeService();
    await expect(service.findOne(SLUG, 'does-not-exist')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('remove deletes the row; a subsequent findOne 404s', async () => {
    const service = makeService();
    await service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 });
    await service.remove(SLUG, 'nightly-backup', ACTOR);
    await expect(service.findOne(SLUG, 'nightly-backup')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('HeartbeatsService.recordPing — FR-010 idempotency + research.md R3 recovery hook', () => {
  beforeEach(() => {
    rows = [];
    nextId = 1;
  });

  it('updates lastSeenAt idempotently — repeated pings never create a second row', async () => {
    const service = makeService();
    await service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 });

    const first = await service.recordPing(TENANT, SLUG, 'nightly-backup');
    const second = await service.recordPing(TENANT, SLUG, 'nightly-backup');

    expect(first?.lastSeenAt).not.toBeNull();
    expect(second?.lastSeenAt).not.toBeNull();
    expect(rows).toHaveLength(1);
  });

  it('returns null for an unregistered heartbeat name, without throwing', async () => {
    const service = makeService();
    const result = await service.recordPing(TENANT, SLUG, 'does-not-exist');
    expect(result).toBeNull();
  });

  it('calls TriggersService.ingestHeartbeatSilence unconditionally on every successful ping, AWAITED (research.md R3/SC-003 — no measurable delay)', async () => {
    const ingestHeartbeatSilence = jest.fn().mockResolvedValue({ outcome: 'ignored' });
    const service = makeService({ ingestHeartbeatSilence });
    await service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 });

    // No setImmediate/flush needed: recordPing awaits the hook before resolving, so by the time
    // this line runs the call has already happened (a real bug found live via the integration
    // test: a fire-and-forget hook let a caller observe the ping as done before the recovery
    // entry existed).
    await service.recordPing(TENANT, SLUG, 'nightly-backup');

    expect(ingestHeartbeatSilence).toHaveBeenCalledTimes(1);
    const [normalized, org] = ingestHeartbeatSilence.mock.calls[0];
    expect(normalized.kind).toBe('recovery');
    expect(normalized.source).toBe('heartbeat');
    expect(org).toEqual({ id: TENANT, slug: SLUG });
  });

  it('a failing recovery hook never surfaces to the caller — recordPing still resolves', async () => {
    const ingestHeartbeatSilence = jest.fn().mockRejectedValue(new Error('boom'));
    const service = makeService({ ingestHeartbeatSilence });
    await service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 });

    await expect(service.recordPing(TENANT, SLUG, 'nightly-backup')).resolves.not.toBeNull();
  });

  it('does not call the recovery hook when no TriggersService is injected (unit-test construction, mirrors @Optional() pattern)', async () => {
    const service = makeService(undefined);
    await service.create(SLUG, ACTOR, { name: 'nightly-backup', expectedIntervalSeconds: 3600, graceSeconds: 300 });
    await expect(service.recordPing(TENANT, SLUG, 'nightly-backup')).resolves.not.toBeNull();
  });
});
