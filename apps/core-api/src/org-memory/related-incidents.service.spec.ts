// related-incidents.service.spec.ts — specs/20260921-101054-war-room-chat-
// context (T054, FR-029). Same hand-built-fake style as
// `org-memory-extraction.service.spec.ts`/`chat-reaction.service.spec.ts`: a
// real in-memory timeline + OCC append, a mocked `@landfall/persistence`
// (`orgByTenantId`/`withTenant`), and a stub `OrgMemoryReadService`. No Nest
// DI, no container.
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import type { MemoryEntry } from '@landfall/org-memory';
import { RelatedSuggestedPayloadSchema } from '@landfall/contracts';
import { RelatedIncidentsService } from './related-incidents.service';
import { beliefStatsOf, type BeliefStats } from './belief-stats';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  orgByTenantId: jest.fn(async () => ({ slug: 'acme', name: 'Acme' })),
  withTenant: jest.fn(),
}));
const { withTenant } = jest.requireMock('@landfall/persistence') as { withTenant: jest.Mock };

const TENANT = '00000000-0000-7000-8000-000000000001';
const INCIDENT = '11111111-2222-4333-8444-555555555555';
const PAST_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const PAST_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const T0 = Date.parse('2026-09-21T10:00:00.000Z');
const at = (n: number): string => new Date(T0 + n * 1000).toISOString();

function memoryEntry(overrides: Partial<MemoryEntry> & Pick<MemoryEntry, 'id' | 'sourceIncidentIds'>): MemoryEntry {
  return {
    subjectType: 'service',
    subjectKey: 'checkout-api',
    tags: [],
    title: 'a memory entry',
    summary: 'summary',
    confidence: 'established',
    status: 'active',
    revision: 1,
    createdAt: at(0),
    updatedAt: at(0),
    ...overrides,
  };
}

interface IncidentRow {
  id: string;
  number: number;
  title: string | null;
}

interface Harness {
  service: RelatedIncidentsService;
  timeline: TimelineEvent[];
  deliver: (event: { type: string; payload?: Record<string, unknown>; actorId?: string }) => Promise<void>;
  append: (type: string, payload: Record<string, unknown>) => number;
  findRelevant: jest.Mock;
  upserts: unknown[];
  /** `MemoryStore.recordCitation` calls: [tenantId, entryId, citingIncidentId, offeredVia]. */
  recordCitation: jest.Mock;
  beliefStats: jest.Mock;
}

/** specs/20261017-120818-jira-follow-ups: a projection row. */
interface FollowUpRow {
  tenantId: string;
  incidentId: string;
  description: string;
  ownerName: string | null;
  status: string;
  issueKey: string | null;
  issueUrl: string | null;
}

function harness(
  opts: {
    entries?: MemoryEntry[];
    incidentRows?: IncidentRow[];
    stats?: Record<string, Partial<BeliefStats>>;
    beliefStatsFails?: boolean;
    /** Rows of `incident_follow_ups`; absent means the table is not mocked at all. */
    followUpRows?: FollowUpRow[];
    /** Simulate a connection RLS does not bind: return every row whatever the filter. */
    followUpsIgnoreFilter?: boolean;
  } = {},
): Harness {
  const timeline: TimelineEvent[] = [];
  const append = (type: string, payload: Record<string, unknown>): number => {
    const seq = timeline.length;
    timeline.push({ seq, type, actorType: 'human', actorId: 'u-dana', occurredAt: at(seq), payload } as TimelineEvent);
    return seq;
  };
  let handler: ((e: unknown) => Promise<void>) | undefined;
  const config = { runsBackgroundRole: () => true };
  const bus = {
    subscribe: jest.fn(async (_s: string, h: (e: unknown) => Promise<void>) => {
      handler = h;
    }),
  };
  const incidents = {
    getTimeline: jest.fn(async () => [...timeline]),
    getState: jest.fn(async () => ({ state: { title: 'checkout-api elevated 5xx' } })),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, ev: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      if (ev.expectedSeq !== timeline.length) throw new ConflictException('seq');
      timeline.push({ seq: ev.expectedSeq, type: ev.type, actorType: 'system', actorId: 'system:related-incidents', occurredAt: at(ev.expectedSeq), payload: ev.payload } as TimelineEvent);
    }),
  };
  const findRelevant = jest.fn(async () => opts.entries ?? []);
  // The real derivation with no citations and no links, overridable per entry.
  const beliefStats = jest.fn(async (_tenantId: string, entries: MemoryEntry[]) => {
    if (opts.beliefStatsFails) throw new Error('links table unavailable');
    return new Map(entries.map((e) => [e.id, { ...beliefStatsOf(e, [], false), ...(opts.stats?.[e.id] ?? {}) }]));
  });
  const orgMemory = { findRelevant, beliefStats };
  const recordCitation = jest.fn(async () => undefined);
  const store = { recordCitation };
  const incidentRows = opts.incidentRows ?? [];
  const upserts: unknown[] = [];
  withTenant.mockImplementation(async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      incident: {
        findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => incidentRows.filter((r) => where.id.in.includes(r.id))),
      },
      relatedIncidentJudgment: {
        upsert: jest.fn(async (args: unknown) => {
          upserts.push(args);
          return {};
        }),
      },
      ...(opts.followUpRows
        ? {
            incidentFollowUp: {
              findMany: jest.fn(async ({ where }: { where: { tenantId: string; incidentId: { in: string[] }; status: { in: string[] } } }) =>
                opts.followUpsIgnoreFilter
                  ? opts.followUpRows!
                  : opts.followUpRows!.filter((r) => r.tenantId === where.tenantId && where.incidentId.in.includes(r.incidentId) && where.status.in.includes(r.status)),
              ),
            },
          }
        : {}),
    }),
  );

  const service = new RelatedIncidentsService(bus as never, incidents as never, {} as never, config as never, orgMemory as never, store as never);
  const deliver = async (event: { type: string; payload?: Record<string, unknown>; actorId?: string }): Promise<void> => {
    if (!handler) await service.onModuleInit();
    await handler!({ streamKey: `incident:${INCIDENT}`, type: event.type, tenantId: TENANT, actorId: event.actorId ?? 'u-dana', payload: event.payload ?? {} });
  };
  return { service, timeline, deliver, append, findRelevant, upserts, recordCitation, beliefStats };
}

describe('RelatedIncidentsService — related.suggested on agent.run.started (T054, FR-029)', () => {
  it('maps findRelevant entries to up to 3 distinct past incidents and appends related.suggested once', async () => {
    const entries = [
      memoryEntry({ id: 'entry-1', sourceIncidentIds: [PAST_A] }),
      memoryEntry({ id: 'entry-2', sourceIncidentIds: [PAST_B, PAST_A] }),
    ];
    const h = harness({
      entries,
      incidentRows: [
        { id: PAST_A, number: 7, title: 'checkout-api 5xx spike' },
        { id: PAST_B, number: 12, title: 'checkout-api pool exhaustion' },
      ],
    });

    await h.deliver({ type: 'agent.run.started' });

    const suggested = h.timeline.filter((e) => e.type === 'related.suggested');
    expect(suggested).toHaveLength(1);
    const candidates = (suggested[0].payload as { candidates: Array<Record<string, unknown>> }).candidates;
    expect(candidates).toHaveLength(2);
    // PAST_A was cited by BOTH entries — ranks first (higher score) and
    // carries both entry ids.
    expect(candidates[0]).toMatchObject({ incidentId: PAST_A, displayId: 'Acme 7', title: 'checkout-api 5xx spike', entryIds: ['entry-1', 'entry-2'] });
    expect(candidates[1]).toMatchObject({ incidentId: PAST_B, displayId: 'Acme 12', title: 'checkout-api pool exhaustion', entryIds: ['entry-2'] });
  });

  it('never suggests the incident being investigated to itself', async () => {
    const entries = [memoryEntry({ id: 'entry-self', sourceIncidentIds: [INCIDENT] }), memoryEntry({ id: 'entry-other', sourceIncidentIds: [PAST_A] })];
    const h = harness({ entries, incidentRows: [{ id: PAST_A, number: 3, title: 'past one' }] });

    await h.deliver({ type: 'agent.run.started' });

    const suggested = h.timeline.filter((e) => e.type === 'related.suggested');
    const candidates = (suggested[0]?.payload as { candidates: Array<Record<string, unknown>> } | undefined)?.candidates ?? [];
    expect(candidates.map((c) => c.incidentId)).toEqual([PAST_A]);
  });

  it('skips silently when findRelevant returns nothing', async () => {
    const h = harness({ entries: [] });

    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'related.suggested')).toHaveLength(0);
  });

  it('skips silently when every candidate incident is the one being investigated (no distinct candidates)', async () => {
    const h = harness({ entries: [memoryEntry({ id: 'entry-self', sourceIncidentIds: [INCIDENT] })] });

    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'related.suggested')).toHaveLength(0);
  });

  it('suggests at most once per incident — a second agent.run.started does not re-suggest', async () => {
    const h = harness({
      entries: [memoryEntry({ id: 'entry-1', sourceIncidentIds: [PAST_A] })],
      incidentRows: [{ id: PAST_A, number: 1, title: 'past one' }],
    });

    await h.deliver({ type: 'agent.run.started' });
    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'related.suggested')).toHaveLength(1);
    expect(h.findRelevant).toHaveBeenCalledTimes(1); // the second run short-circuits before even asking
  });
});

// specs/20261002-second-brain-learning-cycle (FR-025): the brain speaks up
// when a room opens.
describe('RelatedIncidentsService: beliefs offered beside the related incidents (FR-025)', () => {
  const PAST_C = 'cccccccc-0000-4000-8000-000000000003';

  it('offers up to three beliefs, best first, each with its derived maturity, and records each as offered at room open', async () => {
    const entries = [
      memoryEntry({ id: 'entry-1', title: 'pool exhaustion', summary: 'the pool runs out under load', sourceIncidentIds: [PAST_A, PAST_B, PAST_C] }),
      memoryEntry({ id: 'entry-2', title: 'retry storms', summary: 'retries amplify load', sourceIncidentIds: [PAST_A] }),
      memoryEntry({ id: 'entry-3', title: 'third', sourceIncidentIds: [PAST_B] }),
      memoryEntry({ id: 'entry-4', title: 'fourth', sourceIncidentIds: [PAST_B] }),
    ];
    const h = harness({ entries, incidentRows: [{ id: PAST_A, number: 7, title: 'a' }, { id: PAST_B, number: 12, title: 'b' }] });

    await h.deliver({ type: 'agent.run.started' });

    const suggested = h.timeline.filter((e) => e.type === 'related.suggested');
    expect(suggested).toHaveLength(1);
    const payload = suggested[0].payload as { beliefs: Array<Record<string, unknown>> };
    expect(payload.beliefs).toEqual([
      { entryId: 'entry-1', title: 'pool exhaustion', summary: 'the pool runs out under load', maturity: 'established', corroborations: 3 },
      { entryId: 'entry-2', title: 'retry storms', summary: 'retries amplify load', maturity: 'seedling', corroborations: 1 },
      { entryId: 'entry-3', title: 'third', summary: 'summary', maturity: 'seedling', corroborations: 1 },
    ]);
    // The payload is the documented shape (contracts/rest.md section 5).
    expect(RelatedSuggestedPayloadSchema.safeParse(suggested[0].payload).success).toBe(true);
    // Each offered belief, and only those, is on record as offered to THIS incident.
    expect(h.recordCitation.mock.calls).toEqual([
      [TENANT, 'entry-1', INCIDENT, 'room-open'],
      [TENANT, 'entry-2', INCIDENT, 'room-open'],
      [TENANT, 'entry-3', INCIDENT, 'room-open'],
    ]);
  });

  it('appends the card for beliefs alone, when no past incident can be suggested', async () => {
    // A hand-added belief rests on no incident, so there is no candidate.
    const h = harness({ entries: [memoryEntry({ id: 'entry-manual', title: 'page the database owner first', sourceIncidentIds: [], createdByName: 'Dana Ops' })] });

    await h.deliver({ type: 'agent.run.started' });

    const suggested = h.timeline.filter((e) => e.type === 'related.suggested');
    expect(suggested).toHaveLength(1);
    expect(suggested[0].payload).toEqual({
      candidates: [],
      beliefs: [{ entryId: 'entry-manual', title: 'page the database owner first', summary: 'summary', maturity: 'growing', corroborations: 0 }],
    });
  });

  it('never offers architecture context, a belief that is not active, or the lesson this same incident taught', async () => {
    const entries = [
      memoryEntry({ id: 'arch:element:el-1', title: 'checkout-api (service)', sourceIncidentIds: [] }),
      memoryEntry({ id: 'entry-retired', status: 'downgraded', sourceIncidentIds: [PAST_A] }),
      memoryEntry({ id: 'entry-own', sourceIncidentIds: [INCIDENT] }),
      memoryEntry({ id: 'entry-ok', title: 'the one that is offered', sourceIncidentIds: [PAST_A] }),
    ];
    const h = harness({ entries, incidentRows: [{ id: PAST_A, number: 7, title: 'a' }] });

    await h.deliver({ type: 'agent.run.started' });

    const payload = h.timeline.find((e) => e.type === 'related.suggested')!.payload as { beliefs: Array<{ entryId: string }> };
    expect(payload.beliefs.map((b) => b.entryId)).toEqual(['entry-ok']);
    expect(h.recordCitation).toHaveBeenCalledTimes(1);
  });

  it('a card with only related incidents carries no beliefs field (the shape from before this feature)', async () => {
    const h = harness({ entries: [memoryEntry({ id: 'entry-retired', status: 'downgraded', sourceIncidentIds: [PAST_A] })], incidentRows: [{ id: PAST_A, number: 7, title: 'a' }] });

    await h.deliver({ type: 'agent.run.started' });

    const payload = h.timeline.find((e) => e.type === 'related.suggested')!.payload as Record<string, unknown>;
    expect(Object.keys(payload)).toEqual(['candidates']);
    expect(h.recordCitation).not.toHaveBeenCalled();
  });

  it('a second run of the same incident offers nothing again and records nothing again', async () => {
    const h = harness({ entries: [memoryEntry({ id: 'entry-1', sourceIncidentIds: [PAST_A] })], incidentRows: [{ id: PAST_A, number: 1, title: 'past one' }] });

    await h.deliver({ type: 'agent.run.started' });
    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'related.suggested')).toHaveLength(1);
    expect(h.recordCitation).toHaveBeenCalledTimes(1);
  });

  it('does not record an offer when another replica put its card in the room first', async () => {
    const h = harness({ entries: [memoryEntry({ id: 'entry-1', sourceIncidentIds: [PAST_A] })], incidentRows: [{ id: PAST_A, number: 1, title: 'past one' }] });
    // The other replica's card lands between this one's first read and its append.
    let reads = 0;
    const incidents = (h.service as unknown as { incidents: { getTimeline: jest.Mock } }).incidents;
    incidents.getTimeline.mockImplementation(async () => {
      reads += 1;
      if (reads === 2) h.append('related.suggested', { candidates: [] });
      return [...h.timeline];
    });

    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'related.suggested')).toHaveLength(1);
    expect(h.recordCitation).not.toHaveBeenCalled();
  });

  it('still offers the beliefs, as seedlings, when the derived stats cannot be read', async () => {
    const h = harness({ entries: [memoryEntry({ id: 'entry-1', sourceIncidentIds: [PAST_A, PAST_B] })], incidentRows: [{ id: PAST_A, number: 1, title: 'a' }], beliefStatsFails: true });

    await h.deliver({ type: 'agent.run.started' });

    const payload = h.timeline.find((e) => e.type === 'related.suggested')!.payload as { beliefs: Array<Record<string, unknown>> };
    expect(payload.beliefs).toEqual([expect.objectContaining({ entryId: 'entry-1', maturity: 'seedling', corroborations: 2 })]);
  });

  it('clips a long belief summary so the card stays a card', async () => {
    const h = harness({ entries: [memoryEntry({ id: 'entry-1', summary: 'x'.repeat(900), sourceIncidentIds: [PAST_A] })], incidentRows: [{ id: PAST_A, number: 1, title: 'a' }] });

    await h.deliver({ type: 'agent.run.started' });

    const payload = h.timeline.find((e) => e.type === 'related.suggested')!.payload as { beliefs: Array<{ summary: string }> };
    expect(payload.beliefs[0].summary).toHaveLength(400);
  });
});

describe('RelatedIncidentsService — related.judged upserts related_incident_judgments (T054)', () => {
  it('upserts keyed on tenant/investigated-incident/candidate/actor, mapping payload.incidentId to the candidate column', async () => {
    const h = harness();

    await h.deliver({ type: 'related.judged', payload: { suggestedSeq: 0, incidentId: PAST_A, verdict: 'related' }, actorId: 'u-dana' });

    expect(h.upserts).toHaveLength(1);
    const call = h.upserts[0] as { where: { tenantId_incidentId_relatedIncidentId_actorId: Record<string, string> }; create: Record<string, string>; update: Record<string, string> };
    expect(call.where.tenantId_incidentId_relatedIncidentId_actorId).toEqual({
      tenantId: TENANT,
      incidentId: INCIDENT, // the incident being investigated — the event's own streamKey
      relatedIncidentId: PAST_A, // the candidate — the event payload's `incidentId`
      actorId: 'u-dana',
    });
    expect(call.create).toMatchObject({ verdict: 'related' });
    expect(call.update).toEqual({ verdict: 'related' });
  });

  it('a later not_related judgment by the same actor on the same candidate is a second upsert call (replaces via the unique key, not a duplicate row)', async () => {
    const h = harness();

    await h.deliver({ type: 'related.judged', payload: { suggestedSeq: 0, incidentId: PAST_A, verdict: 'related' }, actorId: 'u-dana' });
    await h.deliver({ type: 'related.judged', payload: { suggestedSeq: 0, incidentId: PAST_A, verdict: 'not_related' }, actorId: 'u-dana' });

    expect(h.upserts).toHaveLength(2);
    expect((h.upserts[1] as { update: Record<string, string> }).update.verdict).toBe('not_related');
  });

  it('ignores a malformed related.judged payload (missing candidate id or an unknown verdict) without upserting', async () => {
    const h = harness();

    await h.deliver({ type: 'related.judged', payload: { suggestedSeq: 0, verdict: 'related' }, actorId: 'u-dana' }); // no incidentId
    await h.deliver({ type: 'related.judged', payload: { suggestedSeq: 0, incidentId: PAST_A, verdict: 'maybe' }, actorId: 'u-dana' }); // bad verdict

    expect(h.upserts).toHaveLength(0);
  });
});

// Review round 2026-10-02 (R10): a demo or practice room is offered no belief
// and records no use, by the same predicate the learning pass skips it with.
describe('RelatedIncidentsService: a synthetic room (R10)', () => {
  const entries = [
    memoryEntry({ id: 'entry-1', title: 'pool exhaustion', sourceIncidentIds: [PAST_A] }),
    memoryEntry({ id: 'entry-manual', title: 'page the database owner first', sourceIncidentIds: [], createdByName: 'Dana Ops' }),
  ];

  it.each([
    ['a demo.marked marker', (h: Harness) => { h.append('incident.opened', { title: 'demo' }); h.append('demo.marked', { synthetic: true, practice: true }); }],
    ['a seq-0 incident.triggered that says synthetic, before any marker lands', (h: Harness) => { h.append('incident.triggered', { title: 'sandbox', synthetic: true }); }],
  ])('with %s: appends no card, suggests no real incident, offers no beliefs and records no citation', async (_name, mark) => {
    // Joined with the Demo sandbox (specs/20261002-124029-practice-rooms): nothing
    // real is shown inside a simulated incident, and with no card nobody can file
    // a `related.judged` verdict from one that would move a real memory's ranking.
    const h = harness({ entries, incidentRows: [{ id: PAST_A, number: 7, title: 'a' }] });
    mark(h);

    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'related.suggested')).toEqual([]);
    expect(h.recordCitation).not.toHaveBeenCalled();
    expect(h.beliefStats).not.toHaveBeenCalled();
  });

  it('appends no card at all when beliefs were the only thing there was to show', async () => {
    const h = harness({ entries: [entries[1]] });
    h.append('incident.triggered', { title: 'sandbox', synthetic: true });
    await h.deliver({ type: 'agent.run.started' });
    expect(h.timeline.filter((e) => e.type === 'related.suggested')).toEqual([]);
    expect(h.recordCitation).not.toHaveBeenCalled();
  });

  it('a real room whose trigger merely carries synthetic: false is offered beliefs as usual', async () => {
    const h = harness({ entries, incidentRows: [{ id: PAST_A, number: 7, title: 'a' }] });
    h.append('incident.triggered', { title: 'real', synthetic: false });
    await h.deliver({ type: 'agent.run.started' });
    expect(h.recordCitation).toHaveBeenCalledTimes(2);
  });
});

// specs/20261017-120818-jira-follow-ups (T017, research R7, FR-016/FR-017).
describe('RelatedIncidentsService: open follow-ups on each related incident', () => {
  const OTHER_TENANT = '00000000-0000-7000-8000-0000000000ff';
  const fu = (over: Partial<FollowUpRow>): FollowUpRow => ({
    tenantId: TENANT,
    incidentId: PAST_A,
    description: 'Add a pool saturation alarm',
    ownerName: 'Ravi',
    status: 'open',
    issueKey: 'OPS-7',
    issueUrl: 'https://acme.atlassian.net/browse/OPS-7',
    ...over,
  });
  const entries = [memoryEntry({ id: 'entry-1', sourceIncidentIds: [PAST_A, PAST_B] })];
  const incidentRows = [
    { id: PAST_A, number: 7, title: 'checkout-api 5xx spike' },
    { id: PAST_B, number: 12, title: 'checkout-api pool exhaustion' },
  ];

  async function cardFor(followUpRows: FollowUpRow[], extra: { followUpsIgnoreFilter?: boolean } = {}) {
    const h = harness({ entries, incidentRows, followUpRows, ...extra });
    await h.deliver({ type: 'agent.run.started' });
    const [card] = h.timeline.filter((e) => e.type === 'related.suggested');
    expect(RelatedSuggestedPayloadSchema.safeParse(card.payload).success).toBe(true);
    return (card.payload as { candidates: Array<Record<string, unknown>> }).candidates;
  }

  it("lists a related incident's open and in-progress follow-ups with owner, status and link", async () => {
    const [a, b] = await cardFor([
      fu({}),
      fu({ description: 'Raise the pool', status: 'in-progress', ownerName: null, issueKey: null, issueUrl: null }),
      fu({ incidentId: PAST_B, status: 'done' }),
    ]);
    expect(a['openFollowUps']).toEqual([
      { description: 'Add a pool saturation alarm', ownerName: 'Ravi', status: 'open', issueKey: 'OPS-7', issueUrl: 'https://acme.atlassian.net/browse/OPS-7' },
      { description: 'Raise the pool', status: 'in-progress' },
    ]);
    // all of B's follow-ups are done: nothing extra is shown
    expect(b['openFollowUps']).toBeUndefined();
  });

  it('carries at most five per incident', async () => {
    const [a] = await cardFor(Array.from({ length: 7 }, (_, i) => fu({ description: `item ${i}` })));
    expect(a['openFollowUps']).toHaveLength(5);
  });

  it("never shows another organization's follow-ups, even when the read is not bound by RLS", async () => {
    const [a] = await cardFor([fu({ tenantId: OTHER_TENANT, description: 'their secret' }), fu({})], { followUpsIgnoreFilter: true });
    expect(JSON.stringify(a)).not.toContain('their secret');
    expect(a['openFollowUps']).toHaveLength(1);
  });

  it('reads with an explicit tenant filter and open statuses only', async () => {
    const h = harness({ followUpRows: [] });
    const findMany = jest.fn(async () => []);
    withTenant.mockImplementationOnce(async (_p: unknown, tenantId: string, fn: (tx: unknown) => unknown) => {
      expect(tenantId).toBe(TENANT);
      return fn({ incidentFollowUp: { findMany } });
    });
    await h.service.openFollowUpsFor(TENANT, [PAST_A]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: TENANT, incidentId: { in: [PAST_A] }, status: { in: ['open', 'in-progress'] } } }));
  });

  it('a failed read costs the follow-ups, never the card', async () => {
    const h = harness({ entries, incidentRows });
    await h.deliver({ type: 'agent.run.started' });
    const [card] = h.timeline.filter((e) => e.type === 'related.suggested');
    expect((card.payload as { candidates: unknown[] }).candidates).toHaveLength(2);
  });
});
