// related-incidents.service.spec.ts — specs/20260921-101054-war-room-chat-
// context (T054, FR-029). Same hand-built-fake style as
// `org-memory-extraction.service.spec.ts`/`chat-reaction.service.spec.ts`: a
// real in-memory timeline + OCC append, a mocked `@landfall/persistence`
// (`orgByTenantId`/`withTenant`), and a stub `OrgMemoryReadService`. No Nest
// DI, no container.
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import type { MemoryEntry } from '@landfall/org-memory';
import { RelatedIncidentsService } from './related-incidents.service';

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
}

function harness(opts: { entries?: MemoryEntry[]; incidentRows?: IncidentRow[] } = {}): Harness {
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
  const orgMemory = { findRelevant };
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
    }),
  );

  const service = new RelatedIncidentsService(bus as never, incidents as never, {} as never, config as never, orgMemory as never);
  const deliver = async (event: { type: string; payload?: Record<string, unknown>; actorId?: string }): Promise<void> => {
    if (!handler) await service.onModuleInit();
    await handler!({ streamKey: `incident:${INCIDENT}`, type: event.type, tenantId: TENANT, actorId: event.actorId ?? 'u-dana', payload: event.payload ?? {} });
  };
  return { service, timeline, deliver, append, findRelevant, upserts };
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
