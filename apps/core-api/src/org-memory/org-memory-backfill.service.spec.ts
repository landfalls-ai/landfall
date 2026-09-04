// org-memory-backfill.service.spec.ts — feature 20260904-095747 (FR-019,
// T036). The one-pass sweep over a mocked repository: an entry whose source
// claim never entered the main context is downgraded with the reason and the
// actor; an entry resting on an admitted claim is not; an unreadable source
// incident is left alone; a report-only/off organization (where the gate
// excludes nothing) downgrades nothing; and a second run is a no-op because
// the repository no longer lists what the first run moved.
import { admittedEvent, KIND_POLICIES, projectClaims, stagedEvent, type AdmissionPolicy, type VettingEvent } from '@landfall/vetting';
import type { TimelineEvent } from '@landfall/contracts';
import { BACKFILL_ACTOR, BACKFILL_REASON, everAdmittedSeqsOf, OrgMemoryBackfillService } from './org-memory-backfill.service';

jest.mock('@landfall/persistence', () => ({ PrismaService: class {} }));

const TENANT = '00000000-0000-7000-8000-000000000001';
const INC_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const INC_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const INC_GONE = 'cccccccc-0000-4000-8000-000000000003';
const T0 = Date.parse('2026-09-04T10:00:00.000Z');
const at = (n: number): string => new Date(T0 + n * 1000).toISOString();
const DANA = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' as const };
const LEE = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee SRE', kind: 'member' as const };

/** Incident A: claim 1 admitted, claim 2 staged forever. Incident B: one
 * verified observation (admitted through the platform's own check). */
function timelines(): Record<string, TimelineEvent[]> {
  const a: TimelineEvent[] = [];
  const push = (list: TimelineEvent[], type: string, payload: Record<string, unknown>): number => {
    const seq = list.length;
    list.push({ seq, type, actorType: 'human', actorId: 'u-dana', occurredAt: at(seq), payload } as TimelineEvent);
    return seq;
  };
  const s1 = stagedEvent({ claimClass: 'causal', statement: 'admitted fact', actor: DANA }, at(0));
  const c1 = push(a, s1.type, s1.payload);
  const ad = admittedEvent({ claimSeq: c1, trigger: 'bar-met', actor: LEE }, at(1));
  push(a, ad.type, ad.payload);
  const s2 = stagedEvent({ claimClass: 'causal', statement: 'never admitted lead', actor: DANA }, at(2));
  push(a, s2.type, s2.payload);
  push(a, 'status.changed', { status: 'resolved' });

  const b: TimelineEvent[] = [];
  const s3 = stagedEvent({ claimClass: 'observation', statement: 'verified observation', actor: DANA, descriptorRef: 'd-1' }, at(0));
  const c3 = push(b, s3.type, s3.payload);
  push(b, 'claim.verified', { claimSeq: c3, outcome: 'succeeded', descriptorRef: 'd-1', detail: '12 rows', at: at(1) });
  push(b, 'status.changed', { status: 'resolved' });
  return { [INC_A]: a, [INC_B]: b };
}

function make(opts: { gateEnabled?: boolean; policy?: AdmissionPolicy; extraTimelines?: Record<string, TimelineEvent[]>; extraActive?: Array<[string, Array<{ incidentId: string; seq: number }>]> } = {}) {
  const tl = { ...timelines(), ...(opts.extraTimelines ?? {}) };
  const active = new Map<string, Array<{ incidentId: string; seq: number }>>([
    ['entry-admitted', [{ incidentId: INC_A, seq: 0 }]],
    ['entry-never', [{ incidentId: INC_A, seq: 2 }]],
    ['entry-verified', [{ incidentId: INC_B, seq: 0 }]],
    ['entry-unreadable', [{ incidentId: INC_GONE, seq: 0 }]],
    ['entry-revised-later', [{ incidentId: INC_A, seq: 2 }, { incidentId: INC_A, seq: 0 }]],
    ...(opts.extraActive ?? []),
  ]);
  const config = { runsBackgroundRole: () => true };
  const prisma = { organization: { findMany: jest.fn(async () => [{ id: TENANT, slug: 'acme' }]) } };
  const incidents = {
    getTimeline: jest.fn(async (_slug: string, id: string) => {
      const t = tl[id];
      if (!t) throw new Error('incident not found');
      return t;
    }),
  };
  const admission = {
    effectiveGate: jest.fn(async () => ({
      gateEnabled: opts.gateEnabled ?? true,
      mode: opts.gateEnabled === false ? 'shadow' : 'on',
      ...(opts.policy ? { policy: opts.policy } : {}),
    })),
  };
  const repo = {
    listActiveSourceClaimRefs: jest.fn(async () => [...active.entries()].map(([entryId, refs]) => ({ entryId, refs }))),
    downgrade: jest.fn(async (_t: string, entryId: string) => {
      active.delete(entryId); // the state change the next listing reflects
    }),
  };
  const service = new OrgMemoryBackfillService(config as never, prisma as never, incidents as never, admission as never, repo as never);
  return { service, repo, incidents, prisma, admission };
}

describe('OrgMemoryBackfillService (FR-019)', () => {
  it('downgrades exactly the entries whose claims never entered, with the reason and the actor', async () => {
    const { service, repo } = make();
    const results = await service.run();
    expect(results).toEqual([{ slug: 'acme', checked: 5, downgraded: 1 }]);
    expect(repo.downgrade).toHaveBeenCalledTimes(1);
    expect(repo.downgrade).toHaveBeenCalledWith(TENANT, 'entry-never', { reason: BACKFILL_REASON, actor: BACKFILL_ACTOR });
    expect(BACKFILL_REASON).toBe('never entered the main context');
    expect(BACKFILL_ACTOR).toBe('system:backfill');
  });

  it('projects each source incident once, however many entries rest on it', async () => {
    const { service, incidents, admission } = make();
    await service.run();
    const ids = incidents.getTimeline.mock.calls.map((c) => c[1]);
    expect(ids.filter((id) => id === INC_A)).toHaveLength(1);
    expect(admission.effectiveGate).toHaveBeenCalledTimes(1);
  });

  it('leaves an entry alone when its source incident cannot be read — it demotes only on evidence', async () => {
    const { service, repo } = make();
    await service.run();
    expect(repo.downgrade.mock.calls.map((c) => c[1])).not.toContain('entry-unreadable');
  });

  it('a verified observation counts as in context', async () => {
    const { service, repo } = make();
    await service.run();
    expect(repo.downgrade.mock.calls.map((c) => c[1])).not.toContain('entry-verified');
  });

  it('under a report-only or off gate nothing is downgraded, because nothing was excluded', async () => {
    const { service, repo } = make({ gateEnabled: false });
    const results = await service.run();
    expect(results[0]).toMatchObject({ downgraded: 0 });
    expect(repo.downgrade).not.toHaveBeenCalled();
  });

  it('is idempotent on a second run: what was moved is no longer listed, so nothing is touched again', async () => {
    const { service, repo } = make();
    await service.run();
    expect(repo.downgrade).toHaveBeenCalledTimes(1);
    const second = await service.run();
    expect(second).toEqual([{ slug: 'acme', checked: 4, downgraded: 0 }]);
    expect(repo.downgrade).toHaveBeenCalledTimes(1);
  });

  it('a claim admitted and later decayed by the clock (demoteOnStale) is NOT "never admitted": the sweep leaves its entry alone (PR #2174 review)', async () => {
    // A tenant tightened to `demoteOnStale: true` with a short freshness
    // window. The incident's one claim was admitted on the record; by sweep
    // time (now, weeks later) its evidence is stale, so `projectClaims` drops
    // it out of `admittedSeqs` at query time.
    const policy: AdmissionPolicy = { ...KIND_POLICIES.incident, freshnessMs: 60_000, demoteOnStale: true };
    const INC_DECAY = 'dddddddd-0000-4000-8000-000000000004';
    const OLD = Date.parse('2026-08-01T10:00:00.000Z');
    const oldAt = (n: number): string => new Date(OLD + n * 1000).toISOString();
    const d: TimelineEvent[] = [];
    const push = (type: string, payload: Record<string, unknown>): number => {
      const seq = d.length;
      d.push({ seq, type, actorType: 'human', actorId: 'u-dana', occurredAt: oldAt(seq), payload } as TimelineEvent);
      return seq;
    };
    const s1 = stagedEvent({ claimClass: 'causal', statement: 'admitted, then stale', actor: DANA }, oldAt(0));
    const c1 = push(s1.type, s1.payload);
    const ad = admittedEvent({ claimSeq: c1, trigger: 'bar-met', actor: LEE }, oldAt(1));
    push(ad.type, ad.payload);
    push('status.changed', { status: 'resolved' });

    // The premise the finding rests on, checked rather than assumed: at
    // sweep time the projection itself no longer lists the claim as admitted.
    const atSweep = projectClaims(d as unknown as VettingEvent[], { policy, gateEnabled: true, now: new Date().toISOString() });
    expect(atSweep.admittedSeqs).not.toContain(c1);
    expect(everAdmittedSeqsOf(d)).toEqual(new Set([c1]));

    const { service, repo } = make({ policy, extraTimelines: { [INC_DECAY]: d }, extraActive: [['entry-decayed', [{ incidentId: INC_DECAY, seq: c1 }]]] });
    const results = await service.run();
    expect(results).toEqual([{ slug: 'acme', checked: 6, downgraded: 1 }]);
    expect(repo.downgrade.mock.calls.map((c) => c[1])).toEqual(['entry-never']);
  });

  it('everAdmittedSeqsOf reads only claim.admitted events, and a later claim.demoted does not erase the fact', () => {
    const s1 = stagedEvent({ claimClass: 'causal', statement: 'x', actor: DANA }, at(0));
    const ad = admittedEvent({ claimSeq: 0, trigger: 'bar-met', actor: LEE }, at(1));
    const events = [
      { type: s1.type, payload: s1.payload },
      { type: ad.type, payload: ad.payload },
      { type: 'claim.demoted', payload: { claimSeq: 0, trigger: 'decay' } },
      { type: 'claim.staged', payload: { claimSeq: 7 } },
      { type: 'claim.admitted', payload: {} },
    ];
    expect(everAdmittedSeqsOf(events)).toEqual(new Set([0]));
  });

  it('stays out of the way when another role owns the reactors', async () => {
    const { service, prisma } = make();
    (service as unknown as { config: { runsBackgroundRole: () => boolean } }).config = { runsBackgroundRole: () => false };
    service.onModuleInit();
    await new Promise((r) => setImmediate(r));
    expect(prisma.organization.findMany).not.toHaveBeenCalled();
  });
});
