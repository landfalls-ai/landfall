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
  let inTx = false;
  const visible = () => rows.filter((r) => r.tenantId === currentTenant);
  const tx = {
    $executeRaw: jest.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      currentTenant = String(values[0]);
      return 0;
    }),
    outboxEvent: {
      findMany: jest.fn(async () => visible().filter((r) => r.publishedAt === null)),
      updateMany: jest.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: { publishedAt: Date } }) => {
        const hit = visible().filter((r) => where.id.in.includes(r.id));
        hit.forEach((r) => (r.publishedAt = data.publishedAt));
        return { count: hit.length };
      }),
    },
  };
  const prisma = {
    $queryRaw: jest.fn(async () => tenantsWithPending.map((t) => ({ tenant_id: t }))),
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => {
      inTx = true;
      try {
        return await fn(tx);
      } finally {
        inTx = false;
        currentTenant = null;
      }
    }),
    outboxEvent: {
      // The bare root-client read — under FORCE RLS this sees NOTHING.
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(),
    },
  };
  return { prisma, tx, isInTx: () => inTx };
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
        updateMany: jest.fn(async () => ({ count: 1 })),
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
      outboxEvent: { findMany: jest.fn(), updateMany: jest.fn() },
    };
    const svc = new OutboxService(
      prisma as never,
      { publish: jest.fn() } as unknown as NatsEventBus,
    );

    await expect(svc.relayPendingEvents()).rejects.toThrow('connection refused');
  });
});

describe('OutboxService.relayPendingEvents — publish outside the transaction', () => {
  const T1 = '11111111-1111-4111-8111-111111111111';
  const T2 = '22222222-2222-4222-8222-222222222222';
  const row = (id: string, tenantId: string, n: number): Row => ({
    id,
    tenantId,
    payload: makeEvent(tenantId, n),
    publishedAt: null,
  });

  it('never publishes while a transaction is open', async () => {
    const rows = [row('a1', T1, 1), row('a2', T1, 2)];
    const { prisma, isInTx } = makeRlsPrisma(rows, [T1]);
    const openDuringPublish: boolean[] = [];
    const publish = jest.fn(async () => {
      openDuringPublish.push(isInTx());
    });
    const svc = new OutboxService(prisma as never, { publish } as unknown as NatsEventBus);

    await svc.relayPendingEvents();

    expect(openDuringPublish).toEqual([false, false]);
    expect(rows.every((r) => r.publishedAt !== null)).toBe(true);
  });

  it('stops a tenant at the first failed publish and marks only what went out', async () => {
    const rows = [row('a1', T1, 1), row('a2', T1, 2), row('a3', T1, 3)];
    const { prisma } = makeRlsPrisma(rows, [T1]);
    const publish = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('nats slow'));
    const svc = new OutboxService(prisma as never, { publish } as unknown as NatsEventBus);

    const relayed = await svc.relayPendingEvents();

    expect(relayed).toBe(1);
    // a3 is never attempted: it must not overtake a2.
    expect(publish).toHaveBeenCalledTimes(2);
    expect(rows.map((r) => r.publishedAt !== null)).toEqual([true, false, false]);
  });

  it('keeps draining other tenants when one tenant fails', async () => {
    const rows = [row('a1', T1, 1), row('b1', T2, 1)];
    const { prisma, tx } = makeRlsPrisma(rows, [T1, T2]);
    const realFindMany = tx.outboxEvent.findMany.getMockImplementation()!;
    tx.outboxEvent.findMany.mockImplementationOnce(async () => {
      throw new Error('tenant one is broken');
    });
    tx.outboxEvent.findMany.mockImplementation(realFindMany);
    const publish = jest.fn(async () => undefined);
    const svc = new OutboxService(prisma as never, { publish } as unknown as NatsEventBus);

    const relayed = await svc.relayPendingEvents();

    expect(relayed).toBe(1);
    expect(rows.find((r) => r.id === 'b1')!.publishedAt).not.toBeNull();
    expect(rows.find((r) => r.id === 'a1')!.publishedAt).toBeNull();
  });
});

describe('OutboxService.relayPendingEvents — direct path keeps tenants independent', () => {
  it('a failed publish for one tenant does not stop another tenant on the pre-0032 path', async () => {
    const A = '11111111-1111-4111-8111-111111111111';
    const B = '22222222-2222-4222-8222-222222222222';
    const pending = [
      { id: 'a1', payload: makeEvent(A, 1) },
      { id: 'b1', payload: makeEvent(B, 1) },
    ];
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const prisma = {
      $queryRaw: jest.fn(async () => {
        throw undefinedFunctionError();
      }),
      outboxEvent: { findMany: jest.fn(async () => pending), updateMany },
    };
    const publish = jest.fn(async (_subject: string, event: DomainEvent) => {
      if (event.tenantId === A) throw new Error('nats refused');
    });
    const svc = new OutboxService(prisma as never, { publish } as unknown as NatsEventBus);

    expect(await svc.relayPendingEvents()).toBe(1);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['b1'] } }, data: { publishedAt: expect.any(Date) } });
  });
});
