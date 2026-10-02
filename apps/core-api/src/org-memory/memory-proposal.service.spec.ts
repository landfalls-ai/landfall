// memory-proposal.service.spec.ts — specs/20260921-101054-war-room-chat-context
// (T052b, FR-028, research.md R11). Unit tests (no containers): a fake
// `IncidentsService.getTimelineByTenant` over an in-memory timeline, a fake
// `MemoryStore`, and a real `withTenant` (`@landfall/persistence`, unmocked
// — same pattern `org-memory-embedding-write.spec.ts` uses) over a small
// honest fake Prisma implementing only `memoryProposalDecision.create`/
// `.update`, so the guard-row unique-violation path is exercised with the
// REAL `Prisma.PrismaClientKnownRequestError` class (`instanceof` must work).
import { Prisma, type PrismaService } from '@landfall/persistence';
import type { MemoryProposedFact, TimelineEvent } from '@landfall/contracts';
import { MemoryProposalService } from './memory-proposal.service';

const TENANT = '00000000-0000-7000-8000-000000000001';
const INCIDENT = '11111111-2222-4333-8444-555555555555';
const T0 = Date.parse('2026-09-21T10:00:00.000Z');
const at = (n: number): string => new Date(T0 + n * 1000).toISOString();

function decisionKey(tenantId: string, incidentId: string, proposedSeq: number, factKey: string): string {
  return `${tenantId}|${incidentId}|${proposedSeq}|${factKey}`;
}

function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
}

interface DecisionRow {
  tenantId: string;
  incidentId: string;
  proposedSeq: number;
  factKey: string;
  entryId: string | null;
  decision: string;
}

interface Harness {
  service: MemoryProposalService;
  timeline: TimelineEvent[];
  decisions: Map<string, DecisionRow>;
  createManual: jest.Mock;
  /** What `MemoryStore.listExistingForExtraction` answers: the active entries
   * and the claims each rests on (specs/20261002-second-brain-learning-cycle). */
  existing: Array<{ id: string; sourceClaimRefs: Array<{ incidentId: string; seq: number }> }>;
  subscribe: jest.Mock;
  deliver: (event: { type: string; payload: Record<string, unknown>; actorId?: string }) => Promise<void>;
  append: (type: string, payload: Record<string, unknown>, actorId?: string) => number;
}

function harness(opts?: { runsReactors?: boolean }): Harness {
  const timeline: TimelineEvent[] = [];
  const decisions = new Map<string, DecisionRow>();
  const append = (type: string, payload: Record<string, unknown>, actorId = 'u-dana'): number => {
    const seq = timeline.length;
    timeline.push({ seq, type, actorType: 'human', actorId, occurredAt: at(seq), payload } as TimelineEvent);
    return seq;
  };

  const config = { runsBackgroundRole: () => opts?.runsReactors ?? true };
  let handler: ((e: unknown) => Promise<void>) | undefined;
  const bus = { subscribe: jest.fn(async (_s: string, h: (e: unknown) => Promise<void>) => { handler = h; }) };

  const incidents = {
    getTimelineByTenant: jest.fn(async (_tenantId: string, _incidentId: string, _throughSeq?: number, types?: readonly string[]) =>
      timeline.filter((e) => !types || types.includes(e.type as string)),
    ),
  };

  const tx = {
    // `withTenant` (@landfall/persistence) issues `SELECT set_config(...)`
    // on every transaction before handing it to the callback — a no-op here.
    $executeRaw: async () => undefined,
    memoryProposalDecision: {
      create: async ({ data }: { data: DecisionRow }) => {
        const key = decisionKey(data.tenantId, data.incidentId, data.proposedSeq, data.factKey);
        if (decisions.has(key)) throw uniqueViolation();
        decisions.set(key, { ...data });
        return data;
      },
      update: async ({ where, data }: { where: { tenantId_incidentId_proposedSeq_factKey: Omit<DecisionRow, 'entryId' | 'decision'> }; data: { entryId: string } }) => {
        const w = where.tenantId_incidentId_proposedSeq_factKey;
        const key = decisionKey(w.tenantId, w.incidentId, w.proposedSeq, w.factKey);
        const row = decisions.get(key)!;
        const updated = { ...row, ...data };
        decisions.set(key, updated);
        return updated;
      },
    },
  };
  const prisma = { $transaction: async (fn: (tx: unknown) => unknown) => fn(tx) } as unknown as PrismaService;

  let nextEntrySeq = 0;
  const createManual = jest.fn(async (tenantId: string, input: Record<string, unknown>, actorUserId: string, actorName: string) => ({
    id: `entry-${++nextEntrySeq}`,
    subjectType: input.subjectType,
    subjectKey: input.subjectKey,
    tags: input.tags,
    title: input.title,
    summary: input.summary,
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIncidentIds: input.sourceIncidentIds ?? [],
    createdByUserId: actorUserId,
    createdByName: actorName,
    createdAt: at(999),
    updatedAt: at(999),
    ...(input.expiresAt ? { expiresAt: (input.expiresAt as Date).toISOString() } : {}),
  }));
  const existing: Harness['existing'] = [];
  const store = { name: 'fake', createManual, listExistingForExtraction: jest.fn(async () => existing) };

  const service = new MemoryProposalService(config as never, bus as never, prisma, incidents as never, store as never);

  const deliver = async (event: { type: string; payload: Record<string, unknown>; actorId?: string }): Promise<void> => {
    if (!handler) await service.onModuleInit();
    await handler!({ streamKey: `incident:${INCIDENT}`, type: event.type, tenantId: TENANT, actorId: event.actorId ?? 'u-dana', payload: event.payload });
  };

  return { service, timeline, decisions, createManual, existing, subscribe: bus.subscribe, deliver, append };
}

function proposeFacts(h: Harness, facts: MemoryProposedFact[]): number {
  return h.append('memory.proposed', { facts, origin: 'resolution' }, 'system:extraction');
}

const FACT: MemoryProposedFact = {
  key: 'f1',
  title: 'checkout-api pool exhaustion caused the 5xx',
  summary: 'checkout-api pool exhaustion caused the 5xx',
  subjectType: 'service',
  subjectKey: 'checkout-api',
  sourceClaimRefs: [{ seq: 3 }],
};

describe('MemoryProposalService — live decisions (T052b)', () => {
  it('accepted: writes the entry via createManual with tags/sourceIncidentIds, and back-fills the guard row entryId', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'accepted', displayName: 'Dana Ops' } });

    expect(h.createManual).toHaveBeenCalledTimes(1);
    const [tenantId, input, actorUserId, actorName] = h.createManual.mock.calls[0];
    expect(tenantId).toBe(TENANT);
    expect(input).toMatchObject({ subjectType: 'service', subjectKey: 'checkout-api', title: FACT.title, summary: FACT.summary, sourceIncidentIds: [INCIDENT] });
    expect(input.tags.length).toBeGreaterThan(0);
    expect(input.expiresAt).toBeNull();
    expect(actorUserId).toBe('u-dana');
    expect(actorName).toBe('Dana Ops');

    const row = h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))!;
    expect(row.decision).toBe('accepted');
    expect(row.entryId).toBe('entry-1');
  });

  it('edited: uses the edited title/summary, not the original fact', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    await h.deliver({
      type: 'memory.proposal.decided',
      payload: { proposedSeq, factKey: 'f1', decision: 'edited', edited: { title: 'edited title', summary: 'edited summary' }, displayName: 'Dana Ops' },
    });
    const [, input] = h.createManual.mock.calls[0];
    expect(input).toMatchObject({ title: 'edited title', summary: 'edited summary' });
  });

  it('accepted with an expiry: expiresAt is passed through as a Date', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    const expiresAt = '2026-12-01T00:00:00.000Z';
    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'accepted', expiresAt, displayName: 'Dana Ops' } });
    const [, input] = h.createManual.mock.calls[0];
    expect(input.expiresAt).toBeInstanceOf(Date);
    expect((input.expiresAt as Date).toISOString()).toBe(expiresAt);
  });

  it('rejected: records the decision with entryId null and writes nothing', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'rejected', displayName: 'Dana Ops' } });

    expect(h.createManual).not.toHaveBeenCalled();
    const row = h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))!;
    expect(row).toMatchObject({ decision: 'rejected', entryId: null });
  });

  it('a decision already claimed by another writer (unique violation) is skipped — first decision wins', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    h.decisions.set(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'), {
      tenantId: TENANT,
      incidentId: INCIDENT,
      proposedSeq,
      factKey: 'f1',
      entryId: 'entry-already-there',
      decision: 'accepted',
    });
    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'rejected', displayName: 'Lee SRE' } });

    expect(h.createManual).not.toHaveBeenCalled();
    // the pre-seeded row is untouched — the late decision never landed
    expect(h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))).toMatchObject({ decision: 'accepted', entryId: 'entry-already-there' });
  });

  it('a decision referencing a fact key the proposal never carried is ignored (no throw, no write)', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    await expect(
      h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'no-such-key', decision: 'accepted', displayName: 'Dana Ops' } }),
    ).resolves.toBeUndefined();
    expect(h.createManual).not.toHaveBeenCalled();
  });

  it('ignores every event type other than memory.proposal.decided', async () => {
    const h = harness();
    proposeFacts(h, [FACT]);
    await h.deliver({ type: 'status.changed', payload: { status: 'resolved' } });
    expect(h.createManual).not.toHaveBeenCalled();
  });

  it('does not subscribe when this process does not run the reactors role', async () => {
    const h = harness({ runsReactors: false });
    await h.service.onModuleInit();
    expect(h.subscribe).not.toHaveBeenCalled();
  });
});

describe('MemoryProposalService.foldDecisions — the deliver-new-EventBus compensation (research.md R11)', () => {
  it('applies a decision the live subscriber never saw (reactor was down)', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    // No h.deliver() — this decision arrived while the reactor was not subscribed.
    h.append('memory.proposal.decided', { proposedSeq, factKey: 'f1', decision: 'accepted', displayName: 'Dana Ops' } as unknown as Record<string, unknown>, 'u-dana');

    await h.service.foldDecisions(TENANT, INCIDENT);

    expect(h.createManual).toHaveBeenCalledTimes(1);
    expect(h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))).toMatchObject({ decision: 'accepted', entryId: 'entry-1' });
  });

  it('is idempotent — a second fold after the first already applied writes nothing more', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    h.append('memory.proposal.decided', { proposedSeq, factKey: 'f1', decision: 'accepted', displayName: 'Dana Ops' } as unknown as Record<string, unknown>, 'u-dana');

    await h.service.foldDecisions(TENANT, INCIDENT);
    await h.service.foldDecisions(TENANT, INCIDENT);

    expect(h.createManual).toHaveBeenCalledTimes(1);
  });

  it('a proposal with no matching decision on the timeline is left alone', async () => {
    const h = harness();
    proposeFacts(h, [FACT]);
    await h.service.foldDecisions(TENANT, INCIDENT);
    expect(h.createManual).not.toHaveBeenCalled();
    expect(h.decisions.size).toBe(0);
  });
});

// specs/20261002-second-brain-learning-cycle: the learning pass writes what an
// incident taught without an accept step, so a finding on an old proposal
// card may already be in memory when someone accepts it.
describe('MemoryProposalService — no double write beside a learned lesson (20261002)', () => {
  it('accepting a fact whose finding an active entry already rests on writes nothing and points the guard row at that entry', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    h.existing.push({ id: 'learned-entry', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 3 }] });

    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'accepted' } });

    expect(h.createManual).not.toHaveBeenCalled();
    expect(h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))).toMatchObject({ decision: 'accepted', entryId: 'learned-entry' });
  });

  it('an edited decision is not written either: the learned lesson is the entry, and a person corrects it there', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    h.existing.push({ id: 'learned-entry', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 3 }] });

    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'edited', edited: { title: 'a person\'s wording' } } });

    expect(h.createManual).not.toHaveBeenCalled();
    expect(h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))?.entryId).toBe('learned-entry');
  });

  it('the same seq on ANOTHER incident, or another finding of this one, does not stand in for it', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    h.existing.push({ id: 'other-incident', sourceClaimRefs: [{ incidentId: '99999999-2222-4333-8444-555555555555', seq: 3 }] });
    h.existing.push({ id: 'other-finding', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 4 }] });

    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'accepted' } });

    expect(h.createManual).toHaveBeenCalledTimes(1);
    expect(h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))?.entryId).toBe('entry-1');
  });

  it('a rejected decision still writes nothing and looks nothing up', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    h.existing.push({ id: 'learned-entry', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 3 }] });

    await h.deliver({ type: 'memory.proposal.decided', payload: { proposedSeq, factKey: 'f1', decision: 'rejected' } });

    expect(h.createManual).not.toHaveBeenCalled();
    expect(h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))).toMatchObject({ decision: 'rejected', entryId: null });
  });

  it('the replay of an old timeline (foldDecisions) is guarded the same way', async () => {
    const h = harness();
    const proposedSeq = proposeFacts(h, [FACT]);
    h.append('memory.proposal.decided', { proposedSeq, factKey: 'f1', decision: 'accepted' });
    h.existing.push({ id: 'learned-entry', sourceClaimRefs: [{ incidentId: INCIDENT, seq: 3 }] });

    await h.service.foldDecisions(TENANT, INCIDENT);
    await h.service.foldDecisions(TENANT, INCIDENT);

    expect(h.createManual).not.toHaveBeenCalled();
    expect(h.decisions.get(decisionKey(TENANT, INCIDENT, proposedSeq, 'f1'))?.entryId).toBe('learned-entry');
  });
});
