// org-memory-downgrade.service.spec.ts: specs/20261002-second-brain-learning-cycle
// (FR-015; US2 acceptance scenario 4). When a finding a belief rested on is
// withdrawn, quarantined or demoted after its incident closed, that EVIDENCE is
// withdrawn from the belief, and the belief is retired only when nothing else
// supports it.
//
// The real admission composition (`projectClaims` over claim events built by
// @landfall/vetting's own builders) and the real in-memory memory store; only
// the incident service and the one candidate query are faked.
import { randomUUID } from 'node:crypto';
import type { TimelineEvent } from '@landfall/contracts';
import { admittedEvent, stagedEvent, withdrawnEvent } from '@landfall/vetting';
import { InMemoryMemoryStore, type MemoryEvidenceItem, type MemoryWrite } from '@landfall/org-memory';
import { EVIDENCE_WITHDRAWN_REASON, OrgMemoryDowngradeService } from './org-memory-downgrade.service';

/** The store the candidate query below reads its events from. */
let currentStore: InMemoryMemoryStore;

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  orgByTenantId: jest.fn(async () => ({ slug: 'acme' })),
  // `tx.orgMemoryEvent.findMany({ where: { tenantId, sourceIncidentId } })`:
  // every event sourced from that incident, as the events table would answer.
  withTenant: jest.fn(async (_prisma: unknown, tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      orgMemoryEvent: {
        findMany: async ({ where }: { where: { sourceIncidentId: string } }) => {
          const rows: Array<{ entryId: string }> = [];
          for (const entry of await currentStore.listAll(tenantId)) {
            for (const e of await currentStore.listEvents(tenantId, entry.id)) if (e.sourceIncidentId === where.sourceIncidentId) rows.push({ entryId: entry.id });
          }
          return rows;
        },
      },
    }),
  ),
}));

const TENANT = '00000000-0000-7000-8000-000000000001';
const INCIDENT_A = '11111111-2222-4333-8444-555555555555';
const INCIDENT_B = '99999999-2222-4333-8444-555555555555';
const ACTOR = 'system:learning';
const AT = '2026-10-01T10:00:00.000Z';
const DANA = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' as const };
const LEE = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee SRE', kind: 'member' as const };

class Room {
  readonly timeline: TimelineEvent[] = [];
  status = 'resolved';
  private push(type: string, payload: Record<string, unknown>): number {
    const seq = this.timeline.length;
    this.timeline.push({ seq, type, actorType: 'human', actorId: 'u-dana', occurredAt: AT, payload } as TimelineEvent);
    return seq;
  }
  /** A claim, staged and admitted. Returns its seq. */
  admitted(statement: string): number {
    const staged = stagedEvent({ claimClass: 'causal', statement, provenance: [], actor: DANA }, AT);
    const seq = this.push(staged.type, staged.payload);
    const admitted = admittedEvent({ claimSeq: seq, trigger: 'bar-met', actor: LEE }, AT);
    this.push(admitted.type, admitted.payload);
    return seq;
  }
  withdraw(claimSeq: number): void {
    const b = withdrawnEvent({ claimSeq, actor: DANA }, AT);
    this.push(b.type, b.payload);
  }
}

function harness(opts: { runsReactors?: boolean } = {}) {
  const store = new InMemoryMemoryStore();
  currentStore = store;
  const rooms = new Map<string, Room>([[INCIDENT_A, new Room()], [INCIDENT_B, new Room()]]);
  let handler: ((e: unknown) => Promise<void>) | undefined;
  const config = { runsBackgroundRole: () => opts.runsReactors ?? true };
  const bus = { subscribe: jest.fn(async (_s: string, h: (e: unknown) => Promise<void>) => { handler = h; }) };
  const incidents = {
    getTimeline: jest.fn(async (_slug: string, id: string) => [...rooms.get(id)!.timeline]),
    getState: jest.fn(async (_slug: string, id: string) => ({ state: { status: rooms.get(id)!.status } })),
  };
  const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: true })) };
  const service = new OrgMemoryDowngradeService(config as never, bus as never, incidents as never, {} as never, admission as never, store);
  /** The vetting decision arrives on the bus, as it does after the append. */
  const deliver = async (incidentId: string, type = 'claim.withdrawn'): Promise<void> => {
    if (!handler) await service.onModuleInit();
    await handler?.({ streamKey: `incident:${incidentId}`, type, tenantId: TENANT, payload: {} });
  };
  return { store, service, rooms, a: rooms.get(INCIDENT_A)!, b: rooms.get(INCIDENT_B)!, deliver, subscribe: bus.subscribe };
}

const evidence = (incidentId: string, seq: number, quote: string): MemoryEvidenceItem => ({ incidentId, seq, quote, at: AT });
function lesson(id: string, incidentId: string, seqs: number[], subjectKey = 'checkout-api'): MemoryWrite {
  return {
    kind: 'create',
    entryId: id,
    subjectType: 'service',
    subjectKey,
    tags: ['pool'],
    title: 'checkout-api exhausts its pool',
    summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
    confidence: 'unconfirmed',
    sourceIncidentId: incidentId,
    sourceClaimRef: { incidentId, seq: seqs[0] },
    learned: { lens: 'stability', reasoning: 'r', evidence: seqs.map((s) => evidence(incidentId, s, `finding ${s}`)) },
  };
}
const corroborate = (id: string, incidentId: string, seq: number): MemoryWrite => ({
  kind: 'corroborate',
  entryId: id,
  evidence: [evidence(incidentId, seq, `finding ${seq}`)],
  sourceIncidentId: incidentId,
  sourceClaimRef: { incidentId, seq },
});
const types = async (store: InMemoryMemoryStore, id: string): Promise<string[]> => (await store.listEvents(TENANT, id)).map((e) => e.eventType);

describe('OrgMemoryDowngradeService (FR-015): withdraw the evidence, retire only when nothing is left', () => {
  it('a belief resting on two incidents keeps standing when one finding is withdrawn, with that evidence shown as withdrawn', async () => {
    const h = harness();
    const a1 = h.a.admitted('the pool ran out');
    const b1 = h.b.admitted('the pool ran out again');
    h.b.admitted('something else that stays admitted');
    const id = randomUUID();
    await h.store.applyWrite(TENANT, lesson(id, INCIDENT_A, [a1]), ACTOR);
    await h.store.applyWrite(TENANT, corroborate(id, INCIDENT_B, b1), ACTOR);

    h.b.withdraw(b1);
    await h.deliver(INCIDENT_B);

    const after = (await h.store.getById(TENANT, id))!;
    expect(after.status).toBe('active');
    expect(after.sourceIncidentIds).toEqual([INCIDENT_A]);
    expect(after.evidence).toEqual([evidence(INCIDENT_A, a1, `finding ${a1}`), { ...evidence(INCIDENT_B, b1, `finding ${b1}`), admitted: false }]);
    expect(await types(h.store, id)).toEqual(['memory.entry.created', 'memory.entry.corroborated', 'memory.entry.evidence_withdrawn']);
    const withdrawn = (await h.store.listEvents(TENANT, id))[2];
    expect(withdrawn).toMatchObject({ actor: 'system:downgrade-detector', sourceClaimRef: { incidentId: INCIDENT_B, seq: b1 }, payload: { reason: EVIDENCE_WITHDRAWN_REASON } });
  });

  it('the incident that CREATED the belief losing its finding does not retire a belief another incident supports', async () => {
    const h = harness();
    const a1 = h.a.admitted('the pool ran out');
    h.a.admitted('something else that stays admitted');
    const b1 = h.b.admitted('the pool ran out again');
    const id = randomUUID();
    await h.store.applyWrite(TENANT, lesson(id, INCIDENT_A, [a1]), ACTOR);
    await h.store.applyWrite(TENANT, corroborate(id, INCIDENT_B, b1), ACTOR);

    h.a.withdraw(a1);
    await h.deliver(INCIDENT_A);

    expect(await h.store.getById(TENANT, id)).toMatchObject({ status: 'active', sourceIncidentIds: [INCIDENT_B] });
  });

  it('a belief resting on one finding of one incident is retired when that finding is withdrawn, as before', async () => {
    const h = harness();
    const a1 = h.a.admitted('the pool ran out');
    h.a.admitted('something else that stays admitted');
    const id = randomUUID();
    await h.store.applyWrite(TENANT, lesson(id, INCIDENT_A, [a1]), ACTOR);

    h.a.withdraw(a1);
    await h.deliver(INCIDENT_A);

    expect((await h.store.getById(TENANT, id))!.status).toBe('downgraded');
    expect(await types(h.store, id)).toEqual(['memory.entry.created', 'memory.entry.downgraded']);
    // Retained, never deleted.
    expect((await h.store.listVisible(TENANT)).map((e) => e.id)).toEqual([id]);
  });

  it('checks EVERY finding of the incident, not the first: a second finding of the same incident keeps the belief', async () => {
    const h = harness();
    const a1 = h.a.admitted('the pool ran out');
    const a2 = h.a.admitted('the pool was sized below peak');
    const id = randomUUID();
    await h.store.applyWrite(TENANT, lesson(id, INCIDENT_A, [a1, a2]), ACTOR);

    // The SECOND finding is the one withdrawn; the first event's claim is fine.
    h.a.withdraw(a2);
    await h.deliver(INCIDENT_A);

    const after = (await h.store.getById(TENANT, id))!;
    expect(after).toMatchObject({ status: 'active', sourceIncidentIds: [INCIDENT_A] });
    expect(after.evidence!.map((e) => [e.seq, e.admitted !== false])).toEqual([[a1, true], [a2, false]]);

    // And when the first goes too, nothing is left: retired.
    h.a.admitted('an unrelated finding that stays admitted');
    h.a.withdraw(a1);
    await h.deliver(INCIDENT_A);
    expect((await h.store.getById(TENANT, id))!.status).toBe('downgraded');
  });

  it('an entry from before the learning cycle that two incidents revised is no longer retired on its first claim alone', async () => {
    const h = harness();
    const a1 = h.a.admitted('the first finding');
    h.a.admitted('something else that stays admitted');
    const b1 = h.b.admitted('the second finding');
    await h.store.applyWrite(TENANT, { kind: 'create', subjectType: 'service', subjectKey: 'legacy', tags: [], title: 't', summary: 'the first finding', confidence: 'established', sourceIncidentId: INCIDENT_A, sourceClaimRef: { incidentId: INCIDENT_A, seq: a1 } }, 'system:extraction');
    const id = (await h.store.listAll(TENANT))[0].id;
    await h.store.applyWrite(TENANT, { kind: 'revise', entryId: id, subjectType: 'service', subjectKey: 'legacy', title: 't', summary: 'the second finding', confidence: 'established', sourceIncidentId: INCIDENT_B, sourceClaimRef: { incidentId: INCIDENT_B, seq: b1 } }, 'system:extraction');

    h.a.withdraw(a1);
    await h.deliver(INCIDENT_A);

    const after = (await h.store.getById(TENANT, id))!;
    expect(after).toMatchObject({ status: 'active', sourceIncidentIds: [INCIDENT_B] });
    expect(after.evidence!.find((e) => e.seq === a1)).toMatchObject({ admitted: false, quote: 'the first finding' });
  });

  it('is idempotent: a second trigger on the same incident changes nothing more', async () => {
    const h = harness();
    const a1 = h.a.admitted('the pool ran out');
    const b1 = h.b.admitted('the pool ran out again');
    h.b.admitted('something else that stays admitted');
    const id = randomUUID();
    await h.store.applyWrite(TENANT, lesson(id, INCIDENT_A, [a1]), ACTOR);
    await h.store.applyWrite(TENANT, corroborate(id, INCIDENT_B, b1), ACTOR);
    h.b.withdraw(b1);

    await h.deliver(INCIDENT_B);
    await h.deliver(INCIDENT_B, 'context.quarantined');

    expect((await types(h.store, id)).filter((t) => t === 'memory.entry.evidence_withdrawn')).toHaveLength(1);
  });

  it('leaves alone: an entry whose findings are all still admitted, a hand-written entry, and an entry already retired', async () => {
    const h = harness();
    const a1 = h.a.admitted('the pool ran out');
    const a2 = h.a.admitted('a finding nobody learned from');
    const kept = randomUUID();
    await h.store.applyWrite(TENANT, lesson(kept, INCIDENT_A, [a1]), ACTOR);
    const manual = await h.store.createManual(TENANT, { subjectType: 'runbook', subjectKey: 'pager', title: 'page the owner', summary: 's', tags: [], sourceIncidentIds: [INCIDENT_A] }, 'u-dana', 'Dana Ops');
    const retired = randomUUID();
    await h.store.applyWrite(TENANT, lesson(retired, INCIDENT_A, [a2], 'orders-db'), ACTOR);
    await h.store.downgrade(TENANT, retired, { reason: 'retired by a person', actor: 'user:u-dana' });

    h.a.withdraw(a2);
    await h.deliver(INCIDENT_A);

    expect(await types(h.store, kept)).toEqual(['memory.entry.created']);
    expect((await h.store.getById(TENANT, manual.id))!.status).toBe('active');
    expect(await types(h.store, retired)).toEqual(['memory.entry.created', 'memory.entry.downgraded']);
  });

  it('does nothing while the incident is still open, for an event that cannot invalidate a finding, or in a process that does not own reactors', async () => {
    const h = harness();
    const a1 = h.a.admitted('the pool ran out');
    h.a.admitted('something else that stays admitted');
    const id = randomUUID();
    await h.store.applyWrite(TENANT, lesson(id, INCIDENT_A, [a1]), ACTOR);
    h.a.withdraw(a1);

    h.a.status = 'investigating';
    await h.deliver(INCIDENT_A);
    h.a.status = 'resolved';
    await h.deliver(INCIDENT_A, 'chat.message');
    expect((await h.store.getById(TENANT, id))!.status).toBe('active');

    const off = harness({ runsReactors: false });
    await off.service.onModuleInit();
    expect(off.subscribe).not.toHaveBeenCalled();
  });
});
