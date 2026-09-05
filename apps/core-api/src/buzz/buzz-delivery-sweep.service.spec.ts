// buzz-delivery-sweep.service.spec.ts — the backoff table, the 24 h abandonment,
// and one tenant's sweep through a fake ledger: due rows are claimed and retried
// through the pipeline; a row another replica claimed is left alone.
import { BuzzDeliverySweepService } from './buzz-delivery-sweep.service';
import { ABANDON_AFTER_MS, backoffFor, type BuzzDeliveryRow } from './buzz-delivery.repository';

const TENANT = '00000000-0000-4000-8000-000000000001';

function row(id: string, ageMs: number): BuzzDeliveryRow {
  return {
    id,
    tenantId: TENANT,
    incidentId: 'inc-1',
    sourceSeq: 1,
    kind: 'status',
    commsMessageId: 'msg-1',
    status: 'pending',
    attempts: 1,
    nextAttemptAt: new Date(Date.now() - 1),
    rootEventId: null,
    replyToEventId: null,
    externalEventId: null,
    payloadHash: 'h',
    lastError: 'relay down',
    createdAt: new Date(Date.now() - ageMs),
    leaseUntil: null,
    leaseToken: 'lease-1',
  };
}

describe('backoffFor', () => {
  it('follows 30 s / 2 min / 10 min / 1 h and stays at 1 h', () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffFor)).toEqual([30_000, 120_000, 600_000, 3_600_000, 3_600_000, 3_600_000]);
    expect(ABANDON_AFTER_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe('BuzzDeliverySweepService.sweepTenant', () => {
  function build(due: BuzzDeliveryRow[], claimable: Set<string>) {
    const retried: string[] = [];
    const abandoned: string[] = [];
    const deliveries = {
      due: async () => due,
      claim: async (_t: string, id: string) => (claimable.has(id) ? { ...due.find((r) => r.id === id)!, attempts: 2 } : null),
      markAbandoned: async (_t: string, id: string) => void abandoned.push(id),
    };
    const pipeline = { retry: async (_slug: string, r: BuzzDeliveryRow) => (retried.push(r.id), 'sent' as const) };
    const svc = new BuzzDeliverySweepService(
      { runsBackgroundRole: () => true } as never,
      {} as never,
      deliveries as never,
      pipeline as never,
    );
    (svc as unknown as { slugForTenant: () => Promise<string> }).slugForTenant = async () => 'acme';
    return { svc, retried, abandoned };
  }

  it('retries due rows it can claim and skips ones claimed elsewhere', async () => {
    const { svc, retried } = build([row('a', 1000), row('b', 1000)], new Set(['a']));
    const out = await svc.sweepTenant(TENANT);
    expect(out).toEqual([
      { id: 'a', outcome: 'sent' },
      { id: 'b', outcome: 'claimed-elsewhere' },
    ]);
    expect(retried).toEqual(['a']);
  });

  it('abandons a row older than the retry budget without retrying it', async () => {
    const { svc, retried, abandoned } = build([row('old', ABANDON_AFTER_MS + 1000)], new Set(['old']));
    const out = await svc.sweepTenant(TENANT);
    expect(out).toEqual([{ id: 'old', outcome: 'abandoned' }]);
    expect(abandoned).toEqual(['old']);
    expect(retried).toEqual([]);
  });
});
