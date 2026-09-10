// observation-retention.service.spec.ts — 20260825-architecture-auto-mapping (T038, S6).
//
// Unit tests for the 90-day retention sweep: the SECURITY DEFINER function
// (`landfall_list_tenants_with_expired_observations`) is exercised via its documented
// `isUndefinedFunction` fallback (the same pattern `pagerduty-webhook.spec.ts` and
// `outbox.service.spec.ts` already use to simulate the db-push/test schema where the raw-SQL
// migration was never applied) — a real Testcontainers run against a migrated schema is the
// integration-level counterpart (out of scope for this unit spec).
import { Prisma } from '@landfall/persistence';
import { ObservationRetentionService } from './observation-retention.service';

const TENANT_A = '11111111-2222-4333-8444-555555555555';
const TENANT_B = '22222222-3333-4444-8555-666666666666';

function undefinedFunctionError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('function does not exist', {
    code: 'P2010',
    clientVersion: 'test',
    meta: { code: '42883' },
  });
}

interface FakeRow {
  id: string;
  tenantId: string;
  expiresAt: Date;
}

function makePrisma(rows: FakeRow[]) {
  const deleteManyCalls: Array<{ tenantId: string; where: unknown }> = [];
  return {
    $queryRaw: jest.fn().mockRejectedValue(undefinedFunctionError()),
    observation: {
      findMany: jest.fn().mockImplementation(async ({ where }: { where: { expiresAt: { lte: Date } } }) => {
        const matching = rows.filter((r) => r.expiresAt.getTime() <= where.expiresAt.lte.getTime());
        const seen = new Set<string>();
        return matching
          .filter((r) => (seen.has(r.tenantId) ? false : (seen.add(r.tenantId), true)))
          .map((r) => ({ tenantId: r.tenantId }));
      }),
      // NOTE: ObservationRetentionService's real delete always goes through withTenant's
      // $transaction (below) — this top-level object never has deleteMany called on it
      // directly, matching the real service's own code path.
    },
    $transaction: (fn: (tx: unknown) => unknown) =>
      fn({
        $executeRaw: async () => undefined,
        observation: {
          deleteMany: async ({ where }: { where: { tenantId: string; expiresAt: { lte: Date } } }) => {
            deleteManyCalls.push({ tenantId: where.tenantId, where });
            const before = rows.length;
            const kept = rows.filter((r) => !(r.tenantId === where.tenantId && r.expiresAt.getTime() <= where.expiresAt.lte.getTime()));
            const deleted = before - kept.length;
            rows.length = 0;
            rows.push(...kept);
            return { count: deleted };
          },
        },
      }),
    deleteManyCalls,
    rows,
  };
}

describe('ObservationRetentionService.sweep (T038, S6)', () => {
  it('deletes only rows past expiresAt, leaves unexpired rows and other tenants untouched', async () => {
    const now = new Date('2026-09-10T00:00:00Z');
    const expired = new Date('2026-01-01T00:00:00Z');
    const notYetExpired = new Date('2026-12-01T00:00:00Z');
    const prisma = makePrisma([
      { id: 'obs-1', tenantId: TENANT_A, expiresAt: expired },
      { id: 'obs-2', tenantId: TENANT_A, expiresAt: notYetExpired },
      { id: 'obs-3', tenantId: TENANT_B, expiresAt: notYetExpired },
    ]);
    const service = new ObservationRetentionService(prisma as never);

    const result = await service.sweep(now);

    expect(result.observationsDeleted).toBe(1);
    expect(prisma.rows.map((r) => r.id).sort()).toEqual(['obs-2', 'obs-3']);
  });

  it('one tenant failing does not abort the sweep for the rest (Principle III)', async () => {
    const now = new Date('2026-09-10T00:00:00Z');
    const expired = new Date('2026-01-01T00:00:00Z');
    const prisma = makePrisma([
      { id: 'obs-1', tenantId: TENANT_A, expiresAt: expired },
      { id: 'obs-2', tenantId: TENANT_B, expiresAt: expired },
    ]);
    // Fail withTenant's own $transaction for TENANT_A only.
    const realTransaction = prisma.$transaction.bind(prisma);
    let call = 0;
    prisma.$transaction = ((fn: (tx: unknown) => unknown) => {
      call += 1;
      if (call === 1) throw new Error('tenant A transaction failed');
      return realTransaction(fn);
    }) as never;
    const service = new ObservationRetentionService(prisma as never);

    const result = await service.sweep(now);

    expect(result.tenantsSwept).toBe(2);
    expect(result.observationsDeleted).toBe(1); // only tenant B's row actually got deleted
  });

  it('falls back to a bare cross-tenant query when the SECURITY DEFINER function is absent (db push / test env)', async () => {
    const now = new Date('2026-09-10T00:00:00Z');
    const prisma = makePrisma([{ id: 'obs-1', tenantId: TENANT_A, expiresAt: new Date('2026-01-01T00:00:00Z') }]);
    const service = new ObservationRetentionService(prisma as never);

    await service.sweep(now);

    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.observation.findMany).toHaveBeenCalled(); // the fallback path actually ran
  });
});
