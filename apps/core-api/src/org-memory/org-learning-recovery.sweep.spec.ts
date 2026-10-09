// org-learning-recovery.sweep.spec.ts: specs/20261002-second-brain-learning-cycle,
// review round 2026-10-02 (R4). The sweep that finishes a learning pass which
// started and never completed. A fake Prisma that answers the two reads the
// sweep makes; `OrgMemoryExtractionService.resume` is a jest.fn (its own
// guards are covered in `org-memory-extraction.service.spec.ts`).
import { OrgLearningRecoverySweep, RECOVERY_BATCH, RECOVERY_MAX_AGE_MS, RECOVERY_MIN_AGE_MS } from './org-learning-recovery.sweep';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  withTenant: async (prisma: { tenants: Map<string, unknown> }, tenantId: string, fn: (tx: unknown) => unknown) => fn(prisma.tenants.get(tenantId)),
}));

const NOW = new Date('2026-10-02T12:00:00.000Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const MIN = 60_000;
const TENANT_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const TENANT_B = 'bbbbbbbb-0000-4000-8000-000000000002';

interface Marker { incidentId: string; seq: bigint; type: string; occurredAt: Date }
interface Draft { incidentId: string; status: string; updatedAt: Date }

function harness() {
  const markers = new Map<string, Marker[]>([[TENANT_A, []], [TENANT_B, []]]);
  const drafts = new Map<string, Draft[]>([[TENANT_A, []], [TENANT_B, []]]);
  const queries: Array<{ model: string; where: Record<string, unknown>; take?: number }> = [];
  const txFor = (tenantId: string) => ({
    timelineEvent: {
      findMany: async ({ where, take }: { where: { tenantId: string; type: { in: string[] }; occurredAt: { gte: Date } }; take: number }) => {
        queries.push({ model: 'timelineEvent', where, take });
        return markers
          .get(tenantId)!
          .filter((m) => where.type.in.includes(m.type) && m.occurredAt >= where.occurredAt.gte)
          .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
          .slice(0, take);
      },
    },
    incidentLearningReview: {
      findMany: async ({ where, take }: { where: { tenantId: string; status: string; updatedAt: { gte: Date; lt: Date } }; take: number }) => {
        queries.push({ model: 'incidentLearningReview', where, take });
        return drafts
          .get(tenantId)!
          .filter((d) => d.status === where.status && d.updatedAt >= where.updatedAt.gte && d.updatedAt < where.updatedAt.lt)
          .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
          .slice(0, take);
      },
    },
  });
  const prisma = {
    tenants: new Map([[TENANT_A, txFor(TENANT_A)], [TENANT_B, txFor(TENANT_B)]]),
    organization: { findMany: jest.fn(async () => [{ id: TENANT_A, slug: 'acme' }, { id: TENANT_B, slug: 'globex' }]) },
  };
  const resume = jest.fn(async (_slug: string, _tenantId: string, _incidentId: string): Promise<void> => undefined);
  const sweep = new OrgLearningRecoverySweep(prisma as never, { resume } as never);
  let seq = 0;
  const mark = (tenantId: string, incidentId: string, type: 'started' | 'completed', at: Date): void => {
    markers.get(tenantId)!.push({ incidentId, seq: BigInt(++seq), type: `memory.extraction.${type}`, occurredAt: at });
  };
  const draft = (tenantId: string, incidentId: string, status: string, at: Date): void => {
    drafts.get(tenantId)!.push({ incidentId, status, updatedAt: at });
  };
  return { sweep, prisma, resume, mark, draft, queries };
}

describe('OrgLearningRecoverySweep', () => {
  it('is a sweep-owned scheduled job on a ten-minute cadence', () => {
    const { sweep } = harness();
    expect(sweep).toMatchObject({ name: 'org-learning-recovery-sweep', ownedBy: 'sweeps', cron: '0 */10 * * * *' });
  });

  it('resumes a pass that started and never completed, once its claim is older than the abandon window', async () => {
    const h = harness();
    h.mark(TENANT_A, 'inc-stuck', 'started', ago(20 * MIN));

    expect(await h.sweep.sweepOrg(TENANT_A, 'acme', NOW)).toEqual(['inc-stuck']);
    expect(h.resume).toHaveBeenCalledWith('acme', TENANT_A, 'inc-stuck');
  });

  it('leaves alone a pass that completed, and one whose claim may still be running', async () => {
    const h = harness();
    h.mark(TENANT_A, 'inc-done', 'started', ago(30 * MIN));
    h.mark(TENANT_A, 'inc-done', 'completed', ago(29 * MIN));
    h.mark(TENANT_A, 'inc-running', 'started', ago(RECOVERY_MIN_AGE_MS - MIN));

    expect(await h.sweep.sweepOrg(TENANT_A, 'acme', NOW)).toEqual([]);
    expect(h.resume).not.toHaveBeenCalled();
  });

  it('a second close whose pass failed is found although the first close completed', async () => {
    const h = harness();
    h.mark(TENANT_A, 'inc-reopened', 'started', ago(3 * 60 * MIN));
    h.mark(TENANT_A, 'inc-reopened', 'completed', ago(3 * 60 * MIN - 1000));
    h.mark(TENANT_A, 'inc-reopened', 'started', ago(40 * MIN)); // the second close: never completed

    expect(await h.sweep.sweepOrg(TENANT_A, 'acme', NOW)).toEqual(['inc-reopened']);
  });

  it('resumes a stored draft that was never applied, and not one already complete or still fresh', async () => {
    const h = harness();
    h.draft(TENANT_A, 'inc-drafted', 'drafted', ago(15 * MIN));
    h.draft(TENANT_A, 'inc-complete', 'complete', ago(15 * MIN));
    h.draft(TENANT_A, 'inc-drafting', 'drafted', ago(MIN));

    expect(await h.sweep.sweepOrg(TENANT_A, 'acme', NOW)).toEqual(['inc-drafted']);
  });

  it('names an incident once when both its marker and its draft say it is unfinished', async () => {
    const h = harness();
    h.mark(TENANT_A, 'inc-both', 'started', ago(20 * MIN));
    h.draft(TENANT_A, 'inc-both', 'drafted', ago(19 * MIN));
    expect(await h.sweep.sweepOrg(TENANT_A, 'acme', NOW)).toEqual(['inc-both']);
    expect(h.resume).toHaveBeenCalledTimes(1);
  });

  it('is bounded in age: a failure older than a day is not retried forever', async () => {
    const h = harness();
    h.mark(TENANT_A, 'inc-ancient', 'started', ago(RECOVERY_MAX_AGE_MS + MIN));
    h.draft(TENANT_A, 'inc-ancient-draft', 'drafted', ago(RECOVERY_MAX_AGE_MS + MIN));

    expect(await h.sweep.sweepOrg(TENANT_A, 'acme', NOW)).toEqual([]);
    // The bound is in the query itself, not applied after loading everything.
    for (const q of h.queries) {
      expect(q.take).toBeGreaterThan(0);
      expect(JSON.stringify(q.where)).toContain(new Date(NOW.getTime() - RECOVERY_MAX_AGE_MS).toISOString());
    }
  });

  it('is bounded in size: at most one batch per organization per tick, oldest first', async () => {
    const h = harness();
    for (let i = 0; i < RECOVERY_BATCH + 5; i++) h.mark(TENANT_A, `inc-${String(i).padStart(2, '0')}`, 'started', ago((200 - i) * MIN));

    const resumed = await h.sweep.sweepOrg(TENANT_A, 'acme', NOW);

    expect(resumed).toHaveLength(RECOVERY_BATCH);
    expect(resumed[0]).toBe('inc-00'); // the oldest claim
    expect(h.resume).toHaveBeenCalledTimes(RECOVERY_BATCH);
  });

  it('a pass that fails again does not stop the others, and is not reported as resumed', async () => {
    const h = harness();
    h.mark(TENANT_A, 'inc-still-broken', 'started', ago(60 * MIN));
    h.mark(TENANT_A, 'inc-recoverable', 'started', ago(50 * MIN));
    h.resume.mockImplementationOnce(async () => { throw new Error('model unavailable'); });

    expect(await h.sweep.sweepOrg(TENANT_A, 'acme', NOW)).toEqual(['inc-recoverable']);
    expect(h.resume).toHaveBeenCalledTimes(2);
  });

  it('sweeps every organization inside its own tenant boundary, and one organization failing does not stop the next', async () => {
    const h = harness();
    h.mark(TENANT_A, 'inc-a', 'started', ago(20 * MIN));
    h.mark(TENANT_B, 'inc-b', 'started', ago(20 * MIN));
    (h.prisma.tenants.get(TENANT_A) as { timelineEvent: { findMany: unknown } }).timelineEvent.findMany = async () => { throw new Error('tenant A read failed'); };

    await h.sweep.sweep(NOW);

    expect(h.resume.mock.calls).toEqual([['globex', TENANT_B, 'inc-b']]);
  });

  it('does nothing, quietly, when the organizations cannot be listed', async () => {
    const h = harness();
    h.prisma.organization.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(h.sweep.sweep(NOW)).resolves.toBeUndefined();
    expect(h.resume).not.toHaveBeenCalled();
  });
});
