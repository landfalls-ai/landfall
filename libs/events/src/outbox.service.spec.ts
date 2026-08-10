// outbox.service.spec.ts — #1303's deep root cause, pinned as a unit contract.
//
// The relay must NEVER read outbox_events cross-tenant on an RLS-enforcing
// schema: it enumerates tenants via the SECURITY DEFINER discovery function
// (migration 0032) and drains each tenant inside withTenant. On a pre-0032
// schema (db push local/CI, superuser, no RLS) the function is absent
// (Postgres 42883) and the original direct read is the correct fallback.
import { Prisma } from '@landfall/persistence';
import { OutboxService } from './outbox.service';
import type { NatsEventBus } from './nats-event-bus';
import type { DomainEvent } from './domain-event';

function makeEvent(tenantId: string, n: number): DomainEvent {
  return {
    id: `evt-${tenantId}-${n}`,
    tenantId,
    type: 'chat.message',
    streamKey: 'incident:inc-1',
    seq: n,
    occurredAt: new Date(Date.parse('2026-08-10T10:00:00Z') + n * 1000).toISOString(),
    actorType: 'human',
    actorId: 'user-1',
    payload: { text: 'hello?' },
  } as unknown as DomainEvent;
}

function undefinedFunctionError(): Error {
  const err = new Prisma.PrismaClientKnownRequestError('function does not exist', {
    code: 'P2010',
    clientVersion: 'test',
    meta: { code: '42883' },
  });
  return err;
}

interface Row {
  id: string;
  tenantId: string;
  payload: DomainEvent;
  publishedAt: Date | null;
}

/** In-memory prisma stub: rows are tenant-visible ONLY inside a withTenant tx
 * (mirroring FORCE RLS), and the root-client read sees nothing — exactly the
 * dev-shaped behavior the fix exists for. */
function makeRlsPrisma(rows: Row[], tenantsWithPending: string[]) {
  let currentTenant: string | null = null;
  const visible = () => rows.filter((r) => r.tenantId === currentTenant);
  const tx = {
    $executeRaw: jest.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      currentTenant = String(values[0]);
      return 0;
    }),
    outboxEvent: {
      findMany: jest.fn(async () => visible().filter((r) => r.publishedAt === null)),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: { publishedAt: Date } }) => {
        const row = rows.find((r) => r.id === where.id);
        if (row) row.publishedAt = data.publishedAt;
        return row;
      }),
    },
  };
  const prisma = {
    $queryRaw: jest.fn(async () => tenantsWithPending.map((t) => ({ tenant_id: t }))),
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => {
      const out = await fn(tx);
      currentTenant = null;
      return out;
    }),
    outboxEvent: {
      // The bare root-client read — under FORCE RLS this sees NOTHING.
      findMany: jest.fn(async () => []),
      update: jest.fn(),
    },
  };
  return { prisma, tx };
}

describe('OutboxService.relayPendingEvents (#1303 — RLS-safe relay)', () => {
  it('drains every tenant with pending rows via the discovery function + withTenant', async () => {
    const rows: Row[] = [
      { id: 'a1', tenantId: '11111111-1111-4111-8111-111111111111', payload: makeEvent('11111111-1111-4111-8111-111111111111', 1), publishedAt: null },
      { id: 'a2', tenantId: '11111111-1111-4111-8111-111111111111', payload: makeEvent('11111111-1111-4111-8111-111111111111', 2), publishedAt: null },
      { id: 'b1', tenantId: '22222222-2222-4222-8222-222222222222', payload: makeEvent('22222222-2222-4222-8222-222222222222', 1), publishedAt: null },
    ];
    const { prisma } = makeRlsPrisma(rows, ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']);
    const publish = jest.fn(async () => undefined);
    const svc = new OutboxService(
      prisma as never,
      { publish } as unknown as NatsEventBus,
    );

    const relayed = await svc.relayPendingEvents();

    expect(relayed).toBe(3);
    expect(publish).toHaveBeenCalledTimes(3);
    expect(rows.every((r) => r.publishedAt !== null)).toBe(true);
    // The bare cross-tenant root-client read was never the source of rows.
    expect((prisma.outboxEvent.findMany as jest.Mock).mock.calls.length).toBe(0);
  });

  it('falls back to the direct read when the discovery function is absent (42883)', async () => {
    const pending = [
      { id: 'a1', payload: makeEvent('11111111-1111-4111-8111-111111111111', 1), publishedAt: null },
    ];
    const prisma = {
      $queryRaw: jest.fn(async () => {
        throw undefinedFunctionError();
      }),
      outboxEvent: {
        findMany: jest.fn(async () => pending),
        update: jest.fn(async () => undefined),
      },
    };
    const publish = jest.fn(async () => undefined);
    const svc = new OutboxService(
      prisma as never,
      { publish } as unknown as NatsEventBus,
    );

    const relayed = await svc.relayPendingEvents();

    expect(relayed).toBe(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(prisma.outboxEvent.findMany).toHaveBeenCalled();
  });

  it('propagates a genuine discovery failure rather than silently draining nothing', async () => {
    const prisma = {
      $queryRaw: jest.fn(async () => {
        throw new Error('connection refused');
      }),
      outboxEvent: { findMany: jest.fn(), update: jest.fn() },
    };
    const svc = new OutboxService(
      prisma as never,
      { publish: jest.fn() } as unknown as NatsEventBus,
    );

    await expect(svc.relayPendingEvents()).rejects.toThrow('connection refused');
  });
});
