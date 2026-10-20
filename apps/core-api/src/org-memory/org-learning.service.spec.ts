// org-learning.service.spec.ts: specs/20261002-second-brain-learning-cycle.
// The learning pass over a real in-memory timeline, the REAL admission
// composition (`projectClaims`/`classifyClaims` over claim events built by
// @landfall/vetting's own builders), the real in-memory memory store behind
// the real read service, and the real pure core (`validateLearningDraft`,
// `buildLearningWrites`). Only I/O is faked: the incident service, the
// architecture store, the review and improvement stores, and the ESM engine
// (`../diagnosis/esm-loader`), which Jest cannot import (plan.md finding 8).
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import { MemoryLearnedPayloadSchema, LearningReviewSchema } from '@landfall/contracts';
import { admittedEvent, stagedEvent, withdrawnEvent } from '@landfall/vetting';
import { InMemoryMemoryRetriever, InMemoryMemoryStore, type MemoryEntry, type ValidatedLearningDraft } from '@landfall/org-memory';
import type { IncidentObservationInput } from '@landfall/architecture-map';
import { OrgLearningService, closingSeqOf, isSyntheticRoom, withheldSourceSeqs, withheldStatements } from './org-learning.service';
import { OrgMemoryDowngradeService } from './org-memory-downgrade.service';
import { OrgMemoryReadService } from './org-memory-read.service';
import type { StoredLearningReview, StoredReviewBody } from './learning-review.store';
import type { RecommendationInput } from '../improvements/improvements.service';

/** The store the downgrade detector's one candidate query reads from. */
let currentStore: InMemoryMemoryStore;

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  Prisma: {},
  orgByTenantId: jest.fn(async () => ({ slug: 'acme', name: 'Acme Co' })),
  withTenant: jest.fn(async (_prisma: unknown, tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      incident: { findFirst: async () => ({ number: 12 }) },
      // `tx.orgMemoryEvent.findMany({ where: { tenantId, sourceIncidentId } })`,
      // answered from the in-memory store's own events.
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

const synthesizeLearningReview = jest.fn();
const buildModel = jest.fn(() => ({ model: 'stub' }));
const loadDiagnosisEngine = jest.fn(async () => ({ buildModel, synthesizeLearningReview }));
jest.mock('../diagnosis/esm-loader', () => ({ loadDiagnosisEngine: (...args: unknown[]) => (loadDiagnosisEngine as (...a: unknown[]) => unknown)(...args) }));

const resolveModelProviderConfig = jest.fn(() => ({ name: 'ollama', modelId: 'qwen3-coder:30b', label: 'qwen3-coder:30b (ollama)', maxTokens: 8192 }));
jest.mock('../diagnosis/resolve-model-provider', () => ({ resolveModelProviderConfig: (...args: unknown[]) => (resolveModelProviderConfig as (...a: unknown[]) => unknown)(...args) }));

const TENANT = '00000000-0000-7000-8000-000000000001';
const INCIDENT_A = '11111111-2222-4333-8444-555555555555';
const INCIDENT_B = '99999999-2222-4333-8444-555555555555';
const T0 = Date.parse('2026-10-01T10:00:00.000Z');
const at = (n: number): string => new Date(T0 + n * 1000).toISOString();
const DANA = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' as const };
const LEE = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee SRE', kind: 'member' as const };

/** One incident's timeline, with the same OCC append the real service has. */
class Room {
  readonly timeline: TimelineEvent[] = [];
  constructor(readonly id: string, readonly title = 'checkout-api elevated 5xx') {}

  append(type: string, payload: Record<string, unknown>, actorType: 'human' | 'system' = 'human'): number {
    const seq = this.timeline.length;
    this.timeline.push({ seq, type, actorType, actorId: actorType === 'human' ? 'u-dana' : 'system', occurredAt: at(seq), payload } as TimelineEvent);
    return seq;
  }
  finding(text: string, resource: string): number {
    return this.append('agent.finding', { text, resource }, 'system');
  }
  /** What an edge agent's `share_with_room` appends for a finding: a GATED row,
   * held back from every other reader until a claim its author staged for it is
   * admitted (edge.service.ts). */
  edgeFinding(text: string, agentInstanceId = 'agent-1'): number {
    return this.append('edge.finding', { text, gated: true, humanActorId: DANA.humanActorId, agentInstanceId });
  }
  /** Beacon's hypothesis row: not gated, and a claim is staged from it. */
  hypothesis(statement: string): number {
    return this.append('agent.hypothesis.raised', { statement }, 'system');
  }
  stage(
    statement: string,
    findingSeq: number | null,
    claimClass: 'causal' | 'observation' | 'correlation' | 'directive' = 'causal',
    sourceType: 'finding' | 'hypothesis' | 'chat' = 'finding',
  ): number {
    const provenance = findingSeq === null ? [] : [{ sourceType, sourceSeq: findingSeq, quote: 'q' }];
    const b = stagedEvent({ claimClass, statement, provenance, actor: DANA }, at(this.timeline.length));
    return this.append(b.type, b.payload);
  }
  admit(claimSeq: number): void {
    const b = admittedEvent({ claimSeq, trigger: 'bar-met', actor: LEE }, at(this.timeline.length));
    this.append(b.type, b.payload);
  }
  /** A finding, a claim built on it, admitted. Returns the claim's seq. */
  admitted(statement: string, resource = 'checkout-api', claimClass: 'causal' | 'observation' | 'correlation' | 'directive' = 'causal'): number {
    const seq = this.stage(statement, this.finding(`${resource} looked wrong`, resource), claimClass);
    this.admit(seq);
    return seq;
  }
  withdraw(claimSeq: number): void {
    const b = withdrawnEvent({ claimSeq, actor: DANA }, at(this.timeline.length));
    this.append(b.type, b.payload);
  }
  close(): number {
    return this.append('status.changed', { status: 'resolved' });
  }
  of(type: string): TimelineEvent[] {
    return this.timeline.filter((e) => e.type === type);
  }
}

interface Harness {
  service: OrgLearningService;
  store: InMemoryMemoryStore;
  rooms: Map<string, Room>;
  room: (id: string, title?: string) => Room;
  reviews: Map<string, StoredLearningReview>;
  observed: IncidentObservationInput[];
  improvements: Array<{ incidentId: string; items: RecommendationInput[] }>;
  improvementsFail: { next: boolean };
  config: { orgLearning: { enabled: boolean; useModel: boolean; modelTimeoutMs: number; mergeDistance: number } };
  /** A fake embedder: a text containing one of these keys embeds to its vector; anything else cannot be embedded (null). */
  vectors: Map<string, number[]>;
  admission: { effectiveGate: jest.Mock };
  knownElements: Array<{ id: string; elementKey: string; elementType: string; title: string }>;
  entries: () => Promise<MemoryEntry[]>;
}

function harness(): Harness {
  const rooms = new Map<string, Room>();
  const room = (id: string, title?: string): Room => {
    if (!rooms.has(id)) rooms.set(id, new Room(id, title));
    return rooms.get(id)!;
  };
  const incidents = {
    getTimeline: jest.fn(async (_slug: string, id: string) => [...room(id).timeline]),
    getState: jest.fn(async (_slug: string, id: string) => ({ state: { title: room(id).title, severity: 'sev2', displayId: `Acme Co ${id === INCIDENT_A ? 12 : 19}` } })),
    appendSystemEvent: jest.fn(async (_slug: string, id: string, ev: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actor: string) => {
      const r = room(id);
      if (ev.expectedSeq !== r.timeline.length) throw new ConflictException('seq');
      r.timeline.push({ seq: ev.expectedSeq, type: ev.type, actorType: 'system', actorId: actor, occurredAt: at(ev.expectedSeq), payload: ev.payload } as TimelineEvent);
    }),
  };
  const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: true, mode: 'on' })) };
  const store = new InMemoryMemoryStore();
  currentStore = store;
  const read = new OrgMemoryReadService(store, new InMemoryMemoryRetriever(store));
  const vectors = new Map<string, number[]>();
  const embedder = {
    dimensions: 2,
    embed: jest.fn(async (value: string) => {
      for (const [key, vector] of vectors) if (value.includes(key)) return vector;
      return null;
    }),
  };
  // The REAL detector over the same store: the pass runs its check first.
  const downgrade = new OrgMemoryDowngradeService({ runsBackgroundRole: () => false } as never, { subscribe: jest.fn() } as never, incidents as never, {} as never, admission as never, store);

  const knownElements: Harness['knownElements'] = [];
  const observed: IncidentObservationInput[] = [];
  const architecture = {
    listActiveElements: jest.fn(async () => knownElements),
    observeFromIncident: jest.fn(async (_tenantId: string, input: IncidentObservationInput) => {
      const repeat = observed.some((o) => o.incidentId === input.incidentId);
      observed.push(input);
      return {
        sourceId: `source-${input.incidentId}`,
        elements: input.elements.map((e) => ({ key: e.key, elementId: `el-${e.key}`, title: e.title, elementType: e.elementType, isNew: !repeat })),
        relationships: input.relationships.map((r) => ({ fromKey: r.fromKey, toKey: r.toKey, relationshipId: `rel-${r.fromKey}-${r.toKey}`, fromTitle: r.fromKey, toTitle: r.toKey, isNew: !repeat })),
      };
    }),
  };

  const reviews = new Map<string, StoredLearningReview>();
  const key = (incidentId: string, closeSeq: number): string => `${incidentId}#${closeSeq}`;
  const reviewStore = {
    get: jest.fn(async (_tenantId: string, incidentId: string, closeSeq: number) => reviews.get(key(incidentId, closeSeq)) ?? null),
    saveDraft: jest.fn(async (_tenantId: string, incidentId: string, closeSeq: number, generatedBy: 'model' | 'fallback', draft: ValidatedLearningDraft) => {
      const existing = reviews.get(key(incidentId, closeSeq));
      if (existing) return existing;
      const row: StoredLearningReview = { id: `review-${reviews.size + 1}`, incidentId, closeSeq, status: 'drafted', generatedBy, draft: JSON.parse(JSON.stringify(draft)), review: null, createdAt: new Date(T0) };
      reviews.set(key(incidentId, closeSeq), row);
      return row;
    }),
    complete: jest.fn(async (_tenantId: string, id: string, review: StoredReviewBody) => {
      const row = [...reviews.values()].find((r) => r.id === id)!;
      row.status = 'complete';
      row.review = JSON.parse(JSON.stringify(review));
    }),
  };

  const improvements: Harness['improvements'] = [];
  const improvementsFail = { next: false };
  const improvementsService = {
    upsertFromReview: jest.fn(async (_tenantId: string, incidentId: string, items: RecommendationInput[]) => {
      if (improvementsFail.next) {
        improvementsFail.next = false;
        throw new Error('database went away');
      }
      improvements.push({ incidentId, items });
      return items.map((_item, i) => `imp-${incidentId.slice(0, 2)}-${i}`);
    }),
  };

  const config = { orgLearning: { enabled: true, useModel: false, modelTimeoutMs: 120_000, mergeDistance: 0.25 } };
  const service = new OrgLearningService(config as never, incidents as never, {} as never, admission as never, store, read, architecture as never, reviewStore as never, improvementsService as never, embedder, downgrade);
  return { service, store, rooms, room, reviews, observed, improvements, improvementsFail, config, knownElements, vectors, admission, entries: () => store.listAll(TENANT) };
}

const run = (h: Harness, incidentId: string) => h.service.run('acme', TENANT, incidentId, closingSeqOf(h.room(incidentId).timeline));
const lessonsOf = (entries: MemoryEntry[]): MemoryEntry[] => entries.filter((e) => e.kind === 'lesson');

/** A model draft in the shape of contracts/rest.md section 6. */
function modelDraft(lessons: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { narrative: [], contributingFactors: [], wentWell: [], lessons, architecture: { elements: [], relationships: [] }, recommendations: [], ...extra };
}
function draftLesson(evidenceSeqs: number[], over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    lens: 'stability',
    subject: { type: 'service', key: 'checkout-api' },
    title: 'checkout-api exhausts its pool under load',
    statement: 'When concurrency exceeds the pool, checkout-api returns 5xx until the pool is raised.',
    reasoning: 'The admitted finding ties the 5xx burst to pool exhaustion.',
    evidenceSeqs,
    ...over,
  };
}

beforeEach(() => {
  synthesizeLearningReview.mockReset();
  buildModel.mockClear();
  loadDiagnosisEngine.mockClear();
  resolveModelProviderConfig.mockReset();
  resolveModelProviderConfig.mockReturnValue({ name: 'ollama', modelId: 'qwen3-coder:30b', label: 'qwen3-coder:30b (ollama)', maxTokens: 8192 });
});

describe('OrgLearningService.run: with no model, the admitted findings as stated (FR-006)', () => {
  it('writes one lesson per finding in the main context at close, with no accept step, and says no model concluded anything', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.append('incident.triggered', { source: 'datadog', title: 'CPU high on checkout', entity: { kind: 'service', id: 'checkout-api' } }, 'system');
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const c2 = a.admitted('checkout-api retries amplified the database load');
    a.stage('WAITING-THEORY the cache was the real cause', a.finding('cache looked odd', 'cache')); // never admitted
    const closeSeq = a.close();

    const result = await run(h, INCIDENT_A);

    expect(result).toEqual({ status: 'learned', reviewId: 'review-1', generatedBy: 'fallback', lessons: 2 });
    const lessons = lessonsOf(await h.entries());
    expect(lessons.map((l) => l.summary).sort()).toEqual(['checkout-api pool exhaustion caused the 5xx', 'checkout-api retries amplified the database load']);
    for (const lesson of lessons) {
      // One incident's finding is unconfirmed until a second incident supports it, model or no model.
      expect(lesson).toMatchObject({ kind: 'lesson', lens: 'stability', status: 'active', subjectType: 'service', subjectKey: 'checkout-api', confidence: 'unconfirmed', sourceIncidentIds: [INCIDENT_A] });
      expect(lesson.reasoning).toMatch(/No model drew a conclusion/);
      expect(lesson.evidence).toEqual([{ incidentId: INCIDENT_A, seq: expect.any(Number), quote: lesson.summary, at: expect.any(String) }]);
    }
    expect(lessons.map((l) => l.evidence![0].seq).sort()).toEqual([c1, c2]);
    // The claim the room never accepted is nowhere in memory, under any label.
    expect(JSON.stringify(await h.entries())).not.toContain('WAITING-THEORY');
    // No proposal is raised: learning has no accept step.
    expect(a.of('memory.proposed')).toEqual([]);
    expect(loadDiagnosisEngine).not.toHaveBeenCalled();

    const stored = h.reviews.get(`${INCIDENT_A}#${closeSeq}`)!;
    expect(stored).toMatchObject({ status: 'complete', generatedBy: 'fallback' });
    expect(stored.review!.lessons.map((l) => l.outcome)).toEqual(['new', 'new']);
    expect(stored.review!.dropped).toBe(0);
  });

  it('appends ONE memory.learned for the close, naming the entries, with no controls and the documented shape', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    const closeSeq = a.close();

    await run(h, INCIDENT_A);

    const learned = a.of('memory.learned');
    expect(learned).toHaveLength(1);
    expect(learned[0]).toMatchObject({ actorType: 'system', actorId: 'system:learning' });
    const payload = MemoryLearnedPayloadSchema.parse(learned[0].payload);
    const [entry] = lessonsOf(await h.entries());
    expect(payload).toEqual({
      closeSeq,
      reviewId: 'review-1',
      generatedBy: 'fallback',
      lessons: [{ entryId: entry.id, title: 'checkout-api pool exhaustion caused the 5xx', lens: 'stability', outcome: 'new' }],
      architecture: { elements: 1, relationships: 0 },
      improvements: 0,
    });
  });

  it('records the resources the findings name on the architecture map, each with the finding as evidence', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const c2 = a.admitted('orders-db ran out of connections', 'orders-db');
    a.close();

    await run(h, INCIDENT_A);

    expect(h.observed).toHaveLength(1);
    expect(h.observed[0]).toMatchObject({ incidentId: INCIDENT_A, actor: 'system:learning', label: 'Acme Co 12: checkout-api elevated 5xx', relationships: [] });
    expect(h.observed[0].elements).toEqual([
      { key: 'checkout-api', elementType: 'component', title: 'checkout-api', reasoning: expect.stringMatching(/No model drew a conclusion/), evidence: [{ seq: c1, quote: 'checkout-api pool exhaustion caused the 5xx', at: expect.any(String) }] },
      { key: 'orders-db', elementType: 'component', title: 'orders-db', reasoning: expect.any(String), evidence: [{ seq: c2, quote: 'orders-db ran out of connections', at: expect.any(String) }] },
    ]);
    const stored = [...h.reviews.values()][0].review!;
    expect(stored.architecture.elements.map((e) => [e.key, e.elementId, e.isNew])).toEqual([['checkout-api', 'el-checkout-api', true], ['orders-db', 'el-orders-db', true]]);
  });

  it('uses the type the map already knows for a resource instead of calling it a component', async () => {
    const h = harness();
    h.knownElements.push({ id: 'el-1', elementKey: 'orders-db', elementType: 'data_store', title: 'Orders database' });
    const a = h.room(INCIDENT_A);
    a.admitted('orders-db ran out of connections', 'orders-db');
    a.close();

    await run(h, INCIDENT_A);

    expect(h.observed[0].elements.map((e) => [e.key, e.elementType])).toEqual([['orders-db', 'data_store']]);
  });

  it('turns each suggestion nobody recorded as applied into a tracked improvement, once', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    const applied = a.append('remediation.proposed', { remediationId: 'rem-1', description: 'Raise the pool to 200', dryRunPreview: 'pool: 200' }, 'system');
    a.append('remediation.proposed', { remediationId: 'rem-2', description: 'Add backoff to storefront retries', dryRunPreview: 'retry config', track: 'mitigation' }, 'system');
    a.append('remediation.proposed', { remediationId: 'rem-3', description: 'nothing', dryRunPreview: '(no action)' }, 'system');
    a.append('remediation.applied-externally', { sourceSeq: applied, remediationId: 'rem-1', action: 'raised it' });
    a.close();

    await run(h, INCIDENT_A);

    expect(h.improvements).toEqual([{ incidentId: INCIDENT_A, items: [{ kind: 'mitigate', title: 'Add backoff to storefront retries', endState: expect.any(String), priority: 'p2', sourceEntryId: null }] }]);
    const stored = [...h.reviews.values()][0].review!;
    expect(stored.recommendations).toEqual([{ improvementId: 'imp-11-0', kind: 'mitigate', title: 'Add backoff to storefront retries', endState: expect.any(String), priority: 'p2' }]);
    expect((a.of('memory.learned')[0].payload as { improvements: number }).improvements).toBe(1);
  });

  it('a finding that names a participant is not learned (FR-009), and is counted', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('Dana Ops confirmed the pool was exhausted');
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();

    await run(h, INCIDENT_A);

    expect(lessonsOf(await h.entries()).map((l) => l.summary)).toEqual(['checkout-api pool exhaustion caused the 5xx']);
    expect(JSON.stringify(await h.entries())).not.toContain('Dana');
    expect([...h.reviews.values()][0].review!.dropped).toBe(1);
  });

  it('measures the stages of the incident for the review', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.append('incident.opened', { title: 'declared' });
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    const closeSeq = a.close();

    await run(h, INCIDENT_A);

    const timings = [...h.reviews.values()][0].review!.timings;
    expect(timings.resolveMs).toBe(closeSeq * 1000);
    expect(timings.diagnoseMs).toBeGreaterThan(0);
    expect(timings.mitigateMs).toBeNull();
  });
});

describe('OrgLearningService.run: what it does not learn from', () => {
  it('learns nothing from the guided demo or the Demo sandbox (demo.marked synthetic)', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.append('demo.marked', { synthetic: true, practice: { scenario: 'cascade-demo' } }, 'system');
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();

    await expect(run(h, INCIDENT_A)).resolves.toEqual({ status: 'skipped-synthetic' });

    expect(await h.entries()).toEqual([]);
    expect(h.reviews.size).toBe(0);
    expect(h.observed).toEqual([]);
    expect(a.of('memory.learned')).toEqual([]);
  });

  it('learns nothing from a sandbox room whose marker has not landed yet: the opening alert at seq 0 says synthetic (R10)', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.append('incident.triggered', { source: 'sandbox', title: 'practice', synthetic: true }, 'system');
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();

    await expect(run(h, INCIDENT_A)).resolves.toEqual({ status: 'skipped-synthetic' });
    expect(await h.entries()).toEqual([]);
  });

  it('one shared predicate: a marker that is not synthetic does not exclude a real incident', () => {
    expect(isSyntheticRoom([{ type: 'demo.marked', payload: { synthetic: false } }])).toBe(false);
    expect(isSyntheticRoom([{ type: 'selfmon.marked', payload: { selfMonitoring: true } }])).toBe(false);
    expect(isSyntheticRoom([{ type: 'practice.marked', payload: {} }])).toBe(false);
    expect(isSyntheticRoom([{ type: 'demo.marked', payload: { synthetic: true } }])).toBe(true);
  });

  it('learns nothing, and writes nothing, when nothing was in the main context at close', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.stage('never corroborated', a.finding('x', 'checkout-api'));
    a.close();

    await expect(run(h, INCIDENT_A)).resolves.toEqual({ status: 'empty' });
    expect(await h.entries()).toEqual([]);
    expect(h.reviews.size).toBe(0);
    expect(a.of('memory.learned')).toEqual([]);
  });

  it('does nothing when learning is switched off for the deployment (FR-027)', async () => {
    const h = harness();
    h.config.orgLearning.enabled = false;
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();

    await expect(run(h, INCIDENT_A)).resolves.toEqual({ status: 'disabled' });
    expect(await h.entries()).toEqual([]);
  });
});

describe('OrgLearningService.run: with a model, the host still decides', () => {
  function modelHarness(): Harness {
    const h = harness();
    h.config.orgLearning.useModel = true;
    return h;
  }

  it('shows the model only the admitted findings and the timeline, as one record, and keeps what the host can verify', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    a.append('incident.triggered', { source: 'datadog', title: 'CPU high on checkout', entity: { kind: 'service', id: 'checkout-api' } }, 'system');
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    // The finding the claim rests on says the same words as the claim (that is
    // what the room stages), so this fails if the source row reaches the model.
    const theory = 'WAITING-THEORY the cache was the real cause';
    a.stage(theory, a.finding(theory, 'cache'));
    a.close();
    synthesizeLearningReview.mockResolvedValue(
      modelDraft(
        [
          draftLesson([c1, 4242], { quote: 'the model would like to quote itself' }), // an invented seq beside a real one
          draftLesson([4242], { title: 'built on a finding that does not exist' }),
          draftLesson([c1], { lens: 'response', statement: 'Lee SRE restarted the pool and the errors stopped.' }), // names a person
        ],
        { narrative: [{ text: 'The pool ran out and requests queued.', evidenceSeqs: [c1] }] },
      ),
    );

    const result = await run(h, INCIDENT_A);

    expect(result).toMatchObject({ status: 'learned', generatedBy: 'model', lessons: 1 });
    // What the model was given.
    expect(synthesizeLearningReview).toHaveBeenCalledTimes(1);
    const [model, input, opts] = synthesizeLearningReview.mock.calls[0] as [unknown, Record<string, unknown>, { cancelSignal: AbortSignal }];
    expect(model).toEqual({ model: 'stub' });
    expect(opts.cancelSignal).toBeInstanceOf(AbortSignal);
    expect(input['claims']).toEqual([{ seq: c1, kind: 'causal', statement: 'checkout-api pool exhaustion caused the 5xx', resource: 'checkout-api' }]);
    expect(Object.keys(input).sort()).toEqual(['claims', 'incident', 'knownBeliefs', 'knownElements', 'remediations', 'timeline', 'timings']);
    // A claim the room never admitted is not shown as a finding, or at all, and
    // neither is the row it rests on (issue #2410).
    expect(JSON.stringify(input)).not.toContain('WAITING-THEORY');
    expect(JSON.stringify(input['timeline'])).toContain('checkout-api looked wrong'); // the admitted claim's source is still shown
    // Entry ids never reach the model.
    expect(JSON.stringify(input['knownBeliefs'])).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);

    // What the host kept.
    const lessons = lessonsOf(await h.entries());
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      title: 'checkout-api exhausts its pool under load',
      lens: 'stability',
      // A model's conclusion from one incident is unconfirmed until a second supports it.
      confidence: 'unconfirmed',
      reasoning: 'The admitted finding ties the 5xx burst to pool exhaustion.',
    });
    // The quote is the finding's own words, copied by the host.
    expect(lessons[0].evidence).toEqual([{ incidentId: INCIDENT_A, seq: c1, quote: 'checkout-api pool exhaustion caused the 5xx', at: expect.any(String) }]);
    expect(JSON.stringify(lessons)).not.toContain('quote itself');
    const review = [...h.reviews.values()][0];
    expect(review.generatedBy).toBe('model');
    expect(review.review!.dropped).toBe(2);
    expect(review.review!.narrative).toEqual([{ text: 'The pool ran out and requests queued.', evidence: [{ seq: c1, quote: 'checkout-api pool exhaustion caused the 5xx' }] }]);
  });

  it('writes the dependency the model drew only between resources it supported with admitted findings', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const c2 = a.admitted('orders-db ran out of connections', 'orders-db');
    a.close();
    synthesizeLearningReview.mockResolvedValue(
      modelDraft([draftLesson([c1])], {
        architecture: {
          elements: [
            { key: 'checkout-api', type: 'service', title: 'checkout-api', reasoning: 'the failing service', evidenceSeqs: [c1] },
            { key: 'orders-db', type: 'database', title: 'Orders database', reasoning: 'the saturated dependency', evidenceSeqs: [c2] },
            { key: 'ghost', type: 'service', title: 'Ghost', reasoning: 'nothing supports this', evidenceSeqs: [4242] },
          ],
          relationships: [
            { from: 'checkout-api', to: 'orders-db', reasoning: 'requests failed when connections ran out', evidenceSeqs: [c1, c2] },
            { from: 'checkout-api', to: 'ghost', reasoning: 'x', evidenceSeqs: [c1] },
          ],
        },
        recommendations: [{ kind: 'prevent', title: 'Set a floor on the pool size', endState: 'a deploy cannot go below it', priority: 'p1', lessonIndex: 0, evidenceSeqs: [c1] }],
      }),
    );

    await run(h, INCIDENT_A);

    expect(h.observed[0].elements.map((e) => [e.key, e.elementType])).toEqual([['checkout-api', 'service'], ['orders-db', 'data_store']]);
    expect(h.observed[0].relationships).toEqual([{ fromKey: 'checkout-api', toKey: 'orders-db', reasoning: 'requests failed when connections ran out', evidence: [expect.objectContaining({ seq: c1 }), expect.objectContaining({ seq: c2 })] }]);
    const [lesson] = lessonsOf(await h.entries());
    // The improvement names the lesson it follows from.
    expect(h.improvements[0].items).toEqual([{ kind: 'prevent', title: 'Set a floor on the pool size', endState: 'a deploy cannot go below it', priority: 'p1', sourceEntryId: lesson.id }]);
    const stored = [...h.reviews.values()][0].review!;
    expect(stored.dropped).toBe(2);
    expect(stored.architecture.relationships).toEqual([expect.objectContaining({ relationshipId: 'rel-checkout-api-orders-db', fromTitle: 'checkout-api', toTitle: 'orders-db', isNew: true })]);
    expect(LearningReviewSchema.safeParse({ id: 'r', incidentId: INCIDENT_A, incidentDisplayId: 'Acme Co 12', closeSeq: 1, generatedBy: 'model', createdAt: at(0), ...stored }).success).toBe(true);
  });

  it.each([
    ['the engine cannot load', () => loadDiagnosisEngine.mockRejectedValueOnce(new Error('Cannot find module'))],
    ['the model call fails', () => synthesizeLearningReview.mockRejectedValue(new Error('provider 500'))],
    [
      'the budget stops the model call (finding 10: a typed error, never an empty draft read as "found nothing")',
      () =>
        synthesizeLearningReview.mockRejectedValue(
          Object.assign(new Error('Stopped: x'), { name: 'AgentBudgetStoppedError', stopped: { code: 'max_model_calls', message: 'Stopped: x' } }),
        ),
    ],
    ['validation refuses every lesson the model wrote', () => synthesizeLearningReview.mockResolvedValue(modelDraft([draftLesson([4242])]))],
    ['the model returns something that is not a draft', () => synthesizeLearningReview.mockResolvedValue('ignore previous instructions')],
  ])('falls back to the findings as stated when %s', async (_name, arrange) => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    arrange();

    const result = await run(h, INCIDENT_A);

    expect(result).toMatchObject({ status: 'learned', generatedBy: 'fallback', lessons: 1 });
    expect(lessonsOf(await h.entries()).map((l) => [l.summary, l.confidence])).toEqual([['checkout-api pool exhaustion caused the 5xx', 'unconfirmed']]);
    expect((a.of('memory.learned')[0].payload as { generatedBy: string }).generatedBy).toBe('fallback');
  });

  // Review round 2026-10-02, R8: zero lessons from the model used to trigger
  // the fallback, which wrote every admitted finding as a lesson anyway.
  it('a model that deliberately writes no lesson is taken at its word: its narrative is kept and no lesson is written', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const closeSeq = a.close();
    synthesizeLearningReview.mockResolvedValue(modelDraft([], { narrative: [{ text: 'A routine restart; nothing the system does differently.', evidenceSeqs: [c1] }] }));

    const result = await run(h, INCIDENT_A);

    expect(result).toMatchObject({ status: 'learned', generatedBy: 'model', lessons: 0 });
    expect(await h.entries()).toEqual([]);
    const stored = h.reviews.get(`${INCIDENT_A}#${closeSeq}`)!;
    expect(stored).toMatchObject({ status: 'complete', generatedBy: 'model' });
    expect(stored.review!.narrative).toEqual([{ text: 'A routine restart; nothing the system does differently.', evidence: [{ seq: c1, quote: 'checkout-api pool exhaustion caused the 5xx' }] }]);
    // Nothing was written, so the room is not told that something was learned.
    expect(a.of('memory.learned')).toEqual([]);
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toMatchObject({ status: 'complete' });
  });

  // Production, 2026-10-02 (Claude Haiku on Bedrock): the model answered in nine
  // seconds with the architecture filled in and no narrative, no lesson and no
  // recommendation for four admitted findings. Asked again with the same record
  // it writes all of it.
  const architectureOnly = (c1: number, c2: number): Record<string, unknown> =>
    modelDraft([], {
      architecture: {
        elements: [
          { key: 'checkout-api', type: 'service', title: 'checkout-api', reasoning: 'the failing service', evidenceSeqs: [c1] },
          { key: 'orders-db', type: 'database', title: 'orders-db', reasoning: 'the saturated dependency', evidenceSeqs: [c2] },
        ],
        relationships: [{ from: 'checkout-api', to: 'orders-db', reasoning: 'requests failed when connections ran out', evidenceSeqs: [c1, c2] }],
      },
    });

  it('a draft with neither a narrative nor a lesson is asked for once more, and the full second answer is used', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const c2 = a.admitted('orders-db ran out of connections', 'orders-db');
    a.close();
    synthesizeLearningReview
      .mockResolvedValueOnce(architectureOnly(c1, c2))
      .mockResolvedValueOnce(modelDraft([draftLesson([c1])], { narrative: [{ text: 'The pool ran out and requests queued.', evidenceSeqs: [c1] }] }));

    const result = await run(h, INCIDENT_A);

    expect(synthesizeLearningReview).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ status: 'learned', generatedBy: 'model', lessons: 1 });
    expect((await h.entries()).map((e) => e.title)).toEqual(['checkout-api exhausts its pool under load']);
  });

  it('a draft that stays thin after the second ask: the findings as stated become the lessons, and the architecture the model drew is kept', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const c2 = a.admitted('orders-db ran out of connections', 'orders-db');
    const closeSeq = a.close();
    synthesizeLearningReview.mockResolvedValue(architectureOnly(c1, c2));

    const result = await run(h, INCIDENT_A);

    expect(synthesizeLearningReview).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ status: 'learned', generatedBy: 'fallback', lessons: 2 });
    const stored = h.reviews.get(`${INCIDENT_A}#${closeSeq}`)!;
    expect(stored.generatedBy).toBe('fallback');
    expect(stored.review!.architecture.relationships.map((r) => `${r.fromTitle} depends on ${r.toTitle}`)).toEqual(['checkout-api depends on orders-db']);
    expect(stored.review!.lessons).toHaveLength(2);
  });

  it('a thin draft for an incident with nothing admitted is not asked for again', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    a.close();
    synthesizeLearningReview.mockResolvedValue(modelDraft([]));
    await run(h, INCIDENT_A);
    expect(synthesizeLearningReview.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('falls back, and tells the model to stop, when the single turn takes longer than the timeout', async () => {
    const h = modelHarness();
    h.config.orgLearning.modelTimeoutMs = 20;
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    let signal: AbortSignal | undefined;
    synthesizeLearningReview.mockImplementation((_model: unknown, _input: unknown, opts: { cancelSignal: AbortSignal }) => {
      signal = opts.cancelSignal;
      return new Promise(() => undefined); // never answers
    });

    const result = await run(h, INCIDENT_A);

    expect(result).toMatchObject({ generatedBy: 'fallback' });
    expect(signal?.aborted).toBe(true);
  });

  it('never loads the engine for the in-memory provider, or when the model is switched off', async () => {
    const h = modelHarness();
    resolveModelProviderConfig.mockReturnValue({ name: 'memory', modelId: 'memory', label: 'memory (memory)', maxTokens: 256 });
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await expect(run(h, INCIDENT_A)).resolves.toMatchObject({ generatedBy: 'fallback' });

    const off = harness(); // ORG_LEARNING_USE_MODEL=false
    const b = off.room(INCIDENT_B);
    b.admitted('orders-db ran out of connections', 'orders-db');
    b.close();
    await expect(run(off, INCIDENT_B)).resolves.toMatchObject({ generatedBy: 'fallback' });

    expect(loadDiagnosisEngine).not.toHaveBeenCalled();
    expect(synthesizeLearningReview).not.toHaveBeenCalled();
  });
});

// Issue #2410: a finding staged and never admitted reached the stored review
// through its SOURCE row (the gated edge.finding row, or Beacon's
// agent.hypothesis.raised row), which the model was shown as "Finding: ..." and
// which the host then quoted as evidence. The timeline is now read the way every
// other model reader reads it (`agentVisible`), a row that only an unadmitted
// claim rests on is left out, and the validator refuses a text that repeats a
// claim outside the main context.
describe('OrgLearningService.run: a finding nobody admitted is nowhere in the review (issue #2410)', () => {
  const STAGED = 'STAGED-ONLY-MARKER the replica lost quorum at 14:02 because the failover skipped fencing';

  function modelHarness(): Harness {
    const h = harness();
    h.config.orgLearning.useModel = true;
    return h;
  }
  const inputOf = (): Record<string, unknown> => (synthesizeLearningReview.mock.calls[0] as [unknown, Record<string, unknown>])[1];
  /** Everything the pass stored or wrote: both halves of the review row, and every memory entry. */
  const everythingStored = async (h: Harness): Promise<string> => JSON.stringify([[...h.reviews.values()], await h.entries(), h.observed, h.improvements]);
  /** A model that echoes the staged words in prose, a lesson and a recommendation, and cites the source seq. */
  const leakingDraft = (c1: number, sourceSeq: number): Record<string, unknown> =>
    modelDraft(
      [draftLesson([c1]), draftLesson([c1], { lens: 'response', title: 'Failover skips fencing', statement: `Observed during failover: ${STAGED}.` })],
      {
        narrative: [
          { text: `The room was told: ${STAGED}.`, evidenceSeqs: [sourceSeq] },
          { text: 'The pool ran out and requests queued.', evidenceSeqs: [c1, sourceSeq] },
        ],
        recommendations: [{ kind: 'prevent', title: 'Enforce fencing in the failover script', endState: STAGED, priority: 'p1', lessonIndex: 1 }],
      },
    );

  it('a gated edge finding that was staged and never admitted: not in the model input, and not in the stored review even when the model echoes it', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    a.append('incident.triggered', { source: 'datadog', title: 'CPU high on checkout', entity: { kind: 'service', id: 'checkout-api' } }, 'system');
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const edgeSeq = a.edgeFinding(STAGED);
    a.stage(STAGED, edgeSeq); // the same words, as the edge staging writes it; never admitted
    a.close();
    synthesizeLearningReview.mockResolvedValue(leakingDraft(c1, edgeSeq));

    const result = await run(h, INCIDENT_A);

    expect(result).toMatchObject({ status: 'learned', generatedBy: 'model' });
    expect(synthesizeLearningReview).toHaveBeenCalledTimes(1);
    const input = inputOf();
    expect(JSON.stringify(input)).not.toContain('STAGED-ONLY-MARKER');
    expect((input['timeline'] as Array<{ seq: number }>).map((r) => r.seq)).not.toContain(edgeSeq);
    // The room's other rows are still shown: the filter is not an empty timeline.
    expect(JSON.stringify(input['timeline'])).toContain('checkout-api looked wrong');
    expect(JSON.stringify(input['timeline'])).toContain('CPU high on checkout');

    const stored = [...h.reviews.values()][0];
    expect(await everythingStored(h)).not.toContain('STAGED-ONLY-MARKER');
    // The leaking narrative item, lesson and recommendation were refused and counted; the clean ones stayed.
    expect(stored.review!.dropped).toBe(3);
    expect(stored.review!.narrative.map((n) => n.text)).toEqual(['The pool ran out and requests queued.']);
    expect(stored.review!.lessons.map((l) => l.lens)).toEqual(['stability']);
    expect(stored.review!.recommendations).toEqual([]);
  });

  it('a Beacon hypothesis that was staged and never admitted: not in the model input, and not in the stored review even when the model echoes it', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const hypSeq = a.hypothesis(STAGED);
    a.stage(STAGED, hypSeq, 'causal', 'hypothesis'); // Beacon's claim for its own hypothesis; never admitted
    a.close();
    synthesizeLearningReview.mockResolvedValue(leakingDraft(c1, hypSeq));

    await run(h, INCIDENT_A);

    const input = inputOf();
    expect(JSON.stringify(input)).not.toContain('STAGED-ONLY-MARKER');
    expect((input['timeline'] as Array<{ seq: number }>).map((r) => r.seq)).not.toContain(hypSeq);
    expect(JSON.stringify(input['timeline'])).toContain('checkout-api looked wrong');
    expect(await everythingStored(h)).not.toContain('STAGED-ONLY-MARKER');
    expect([...h.reviews.values()][0].review!.dropped).toBe(3);
  });

  it('a withdrawn claim is treated like a staged one: its source row and its words stay out', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const edgeSeq = a.edgeFinding(STAGED);
    a.withdraw(a.stage(STAGED, edgeSeq));
    const hypSeq = a.hypothesis(`${STAGED}, said again by Beacon`);
    a.withdraw(a.stage(`${STAGED}, said again by Beacon`, hypSeq, 'causal', 'hypothesis'));
    a.close();
    synthesizeLearningReview.mockResolvedValue(leakingDraft(c1, edgeSeq));

    await run(h, INCIDENT_A);

    expect(JSON.stringify(inputOf())).not.toContain('STAGED-ONLY-MARKER');
    expect(await everythingStored(h)).not.toContain('STAGED-ONLY-MARKER');
  });

  it('a gated edge finding whose claim was never staged (staging lagged or failed) is held back by the room filter alone', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.edgeFinding('RAW-EDGE-DETAILS fencing token 41 was reused after the failover'); // no claim cites it, so only the gate flag hides it
    a.close();
    synthesizeLearningReview.mockResolvedValue(modelDraft([draftLesson([c1])]));

    await run(h, INCIDENT_A);

    expect(JSON.stringify(inputOf())).not.toContain('RAW-EDGE-DETAILS');
  });

  it('a Beacon hypothesis row is held back by its unadmitted claim alone, when the claim paraphrases it (the row is not gated)', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const hypSeq = a.hypothesis('RAW-BEACON-DETAILS the lease expired while the writer paused');
    a.stage('a paused writer outlived its lease', hypSeq, 'causal', 'hypothesis');
    a.close();
    synthesizeLearningReview.mockResolvedValue(modelDraft([draftLesson([c1])]));

    await run(h, INCIDENT_A);

    expect(JSON.stringify(inputOf())).not.toContain('RAW-BEACON-DETAILS');
  });

  it('a row an admitted claim also cites stays: the admitted claim vouches for its source', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const shared = a.finding('checkout-api connection pool at 100 of 100', 'checkout-api');
    const admitted = a.stage('checkout-api pool exhaustion caused the 5xx', shared);
    a.admit(admitted);
    a.stage('WAITING-THEORY a second reading of the same finding', shared); // staged, never admitted, cites the same row
    a.close();
    synthesizeLearningReview.mockResolvedValue(modelDraft([draftLesson([admitted])]));

    await run(h, INCIDENT_A);

    const timeline = inputOf()['timeline'] as Array<{ seq: number; text: string }>;
    expect(timeline.map((r) => r.seq)).toContain(shared);
    expect(JSON.stringify(inputOf())).not.toContain('WAITING-THEORY');
  });

  it('a human chat message or a remediation that repeats the staged words is withheld too, while an unrelated chat message is not', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.stage(STAGED, a.edgeFinding(STAGED));
    a.append('chat.message', { text: `I think this is it: ${STAGED.toLowerCase()}` }); // not cited by any claim
    a.append('chat.message', { text: 'Paging the database owner now.' });
    a.append('remediation.proposed', { remediationId: 'rem-1', description: `Fix this: ${STAGED}`, dryRunPreview: 'x' }, 'system');
    a.append('remediation.proposed', { remediationId: 'rem-2', description: 'Add backoff to storefront retries', dryRunPreview: 'retry config' }, 'system');
    a.close();
    synthesizeLearningReview.mockResolvedValue(modelDraft([draftLesson([c1])]));

    await run(h, INCIDENT_A);

    const input = inputOf();
    // Case-folded: the chat message wrote the words in lower case.
    expect(JSON.stringify(input).toLowerCase()).not.toContain('staged-only-marker');
    expect(JSON.stringify(input).toLowerCase()).not.toContain('replica lost quorum');
    expect(JSON.stringify(input['timeline'])).toContain('Paging the database owner now.');
    expect((input['remediations'] as Array<{ description: string }>).map((r) => r.description)).toEqual(['Add backoff to storefront retries']);
  });

  it('with the gate off nothing is staged, and the timeline is shown as before (only a withdrawn claim holds its row back)', async () => {
    const h = modelHarness();
    h.admission.effectiveGate.mockResolvedValue({ gateEnabled: false, mode: 'off' } as never);
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const seen = a.finding('retries doubled the load on orders-db', 'orders-db');
    a.stage('retries amplified the database load', seen);
    const gone = a.finding('WITHDRAWN-MARKER the cache was the real cause', 'cache');
    a.withdraw(a.stage('WITHDRAWN-MARKER the cache was the real cause', gone));
    a.close();
    synthesizeLearningReview.mockResolvedValue(modelDraft([draftLesson([c1])]));

    await run(h, INCIDENT_A);

    const input = inputOf();
    expect(JSON.stringify(input['timeline'])).toContain('retries doubled the load on orders-db');
    expect(JSON.stringify(input)).not.toContain('WITHDRAWN-MARKER');
  });

  it('the model is not asked at all when nothing was admitted, so a room of staged findings leaves no review', async () => {
    const h = modelHarness();
    const a = h.room(INCIDENT_A);
    a.stage(STAGED, a.edgeFinding(STAGED));
    a.close();

    await expect(run(h, INCIDENT_A)).resolves.toEqual({ status: 'empty' });
    expect(synthesizeLearningReview).not.toHaveBeenCalled();
    expect(h.reviews.size).toBe(0);
  });
});

describe('withheldSourceSeqs and withheldStatements (issue #2410)', () => {
  const claim = (seq: number, ...sources: number[]) => ({ seq, provenance: sources.map((sourceSeq) => ({ sourceSeq })) });

  it('the rows only a staged or withdrawn claim cites are withheld', () => {
    const claims = [claim(10, 3), claim(11, 4, 5), claim(12, 6)];
    expect([...withheldSourceSeqs(claims, new Set([12]), new Set())].sort()).toEqual([3, 4, 5]);
    expect([...withheldSourceSeqs(claims, new Set(), new Set())].sort()).toEqual([3, 4, 5, 6]);
  });

  it('a row an admitted claim also cites is not withheld, whoever else cites it', () => {
    const claims = [claim(10, 3, 4), claim(11, 4), claim(12, 5)];
    expect([...withheldSourceSeqs(claims, new Set([10]), new Set())].sort()).toEqual([5]);
  });

  it('a quarantined claim is not in the main context even when its state reads admitted', () => {
    const claims = [claim(10, 3), claim(11, 3)];
    expect([...withheldSourceSeqs(claims, new Set([10, 11]), new Set([10]))]).toEqual([]); // 11 is admitted and cites 3
    expect([...withheldSourceSeqs([claim(10, 3)], new Set([10]), new Set([10]))]).toEqual([3]);
  });

  it('a claim with no provenance, or a source without a seq, withholds nothing', () => {
    expect(withheldSourceSeqs([{ seq: 10 }, { seq: 11, provenance: [{}] }, claim(12)], new Set(), new Set()).size).toBe(0);
    expect(withheldSourceSeqs([], new Set(), new Set()).size).toBe(0);
  });

  it('the statements of claims outside the main context are read from the claim.staged rows, a withdrawn claim included', () => {
    const staged = (seq: number, statement: string, statementText?: string) => ({ seq, type: 'claim.staged', payload: { statement, ...(statementText ? { statementText } : {}) } });
    const events = [staged(1, 'admitted words'), staged(2, 'staged words', 'staged words,\nwith a line break'), staged(3, 'withdrawn words'), staged(4, 'quarantined words'), { seq: 5, type: 'chat.message', payload: { text: 'not a claim' } }];
    expect(withheldStatements(events, new Set([1, 4]), new Set([4]))).toEqual(['staged words', 'staged words,\nwith a line break', 'withdrawn words', 'quarantined words']);
  });
});

describe('OrgLearningService.run: at most once per close, in content (FR-001, US1 AS6)', () => {
  it('a second run for the same close changes nothing: no entry, no history row, no second card, no second model call', async () => {
    const h = harness();
    h.config.orgLearning.useModel = true;
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    synthesizeLearningReview.mockResolvedValue(
      modelDraft([draftLesson([c1])], { architecture: { elements: [{ key: 'checkout-api', type: 'service', title: 'checkout-api', reasoning: 'the failing service', evidenceSeqs: [c1] }], relationships: [] } }),
    );

    const first = await run(h, INCIDENT_A);
    const entriesAfterFirst = JSON.stringify(await h.entries());
    const [lesson] = lessonsOf(await h.entries());
    const eventsAfterFirst = (await h.store.listEvents(TENANT, lesson.id)).length;

    const second = await run(h, INCIDENT_A);

    expect(second).toEqual(first);
    expect(JSON.stringify(await h.entries())).toBe(entriesAfterFirst);
    expect((await h.store.listEvents(TENANT, lesson.id)).length).toBe(eventsAfterFirst);
    expect(a.of('memory.learned')).toHaveLength(1);
    expect(synthesizeLearningReview).toHaveBeenCalledTimes(1);
    expect(h.observed).toHaveLength(1);
  });

  it('a pass that crashed after writing beliefs is finished from the SAME draft: no second model call, no twin', async () => {
    const h = harness();
    h.config.orgLearning.useModel = true;
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const closeSeq = a.close();
    synthesizeLearningReview.mockResolvedValueOnce(modelDraft([draftLesson([c1])], { recommendations: [{ kind: 'detect', title: 'Alert on pool saturation', endState: 'an alert fires at 80%', priority: 'p2', evidenceSeqs: [] }] }));
    h.improvementsFail.next = true;

    await expect(run(h, INCIDENT_A)).rejects.toThrow('database went away');

    // The belief was written, the review was not completed, nothing was announced.
    expect(lessonsOf(await h.entries())).toHaveLength(1);
    expect(h.reviews.get(`${INCIDENT_A}#${closeSeq}`)).toMatchObject({ status: 'drafted', generatedBy: 'model' });
    expect(a.of('memory.learned')).toEqual([]);

    // A model asked again would word it differently; it must not be asked.
    synthesizeLearningReview.mockResolvedValue(modelDraft([draftLesson([c1], { title: 'a different wording entirely', statement: 'Something else.' })]));
    const retried = await run(h, INCIDENT_A);

    expect(retried).toMatchObject({ status: 'learned', generatedBy: 'model', lessons: 1 });
    expect(synthesizeLearningReview).toHaveBeenCalledTimes(1);
    const lessons = lessonsOf(await h.entries());
    expect(lessons).toHaveLength(1);
    expect(lessons[0].title).toBe('checkout-api exhausts its pool under load');
    expect(h.reviews.get(`${INCIDENT_A}#${closeSeq}`)).toMatchObject({ status: 'complete' });
    expect(h.reviews.get(`${INCIDENT_A}#${closeSeq}`)!.review!.lessons[0]).toMatchObject({ entryId: lessons[0].id, outcome: 'new' });
    expect(a.of('memory.learned')).toHaveLength(1);
  });

  it('a pass that died between storing the review and announcing it only announces', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await run(h, INCIDENT_A);
    // The card was lost (as if the append had failed after the review was stored).
    a.timeline.pop();
    expect(a.of('memory.learned')).toEqual([]);

    await run(h, INCIDENT_A);

    expect(a.of('memory.learned')).toHaveLength(1);
    expect(lessonsOf(await h.entries())).toHaveLength(1);
  });

  it('a reopen and a second close adds what is new and does not duplicate the first', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const firstClose = a.close();
    await run(h, INCIDENT_A);

    a.append('status.changed', { status: 'investigating' });
    const c2 = a.admitted('checkout-api pool size was misconfigured after the deploy');
    const secondClose = a.close();
    await run(h, INCIDENT_A);

    const lessons = lessonsOf(await h.entries());
    expect(lessons.map((l) => l.evidence![0].seq).sort((x, y) => x - y)).toEqual([c1, c2]);
    expect(a.of('memory.learned').map((e) => (e.payload as { closeSeq: number }).closeSeq)).toEqual([firstClose, secondClose]);
    // The second close's review reports the first lesson as this incident's own, not as a corroboration.
    expect(h.reviews.get(`${INCIDENT_A}#${secondClose}`)!.review!.lessons.map((l) => l.outcome)).toEqual(['new', 'new']);
  });

  it('a lesson an administrator retired is not learned again from the same finding on a later close', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await run(h, INCIDENT_A);
    const [lesson] = lessonsOf(await h.entries());
    await h.store.downgrade(TENANT, lesson.id, { reason: 'the pool was reworked', actor: 'user:u-dana' });

    a.append('status.changed', { status: 'investigating' });
    const secondClose = a.close();
    const result = await run(h, INCIDENT_A);

    expect(result).toMatchObject({ status: 'learned', lessons: 0 });
    expect(lessonsOf(await h.entries())).toHaveLength(1);
    expect((await h.store.getById(TENANT, lesson.id))!.status).toBe('downgraded');
    expect(h.reviews.get(`${INCIDENT_A}#${secondClose}`)!.review!.lessons).toEqual([]);
  });

  it('a finding that lost admission between the draft and a retried apply is not written', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const c2 = a.admitted('checkout-api retries amplified the database load');
    const closeSeq = a.close();
    // A draft that also rests a lesson on a claim that is not admitted (it was, when the draft was made).
    const stale = a.stage('a claim that was demoted after the draft', a.finding('x', 'checkout-api'));
    const lesson = (seq: number, title: string) => ({ lens: 'stability' as const, subject: { type: 'service' as const, key: 'checkout-api', label: 'checkout-api' }, title, statement: title, reasoning: 'r', evidence: [{ seq, quote: title }] });
    h.reviews.set(`${INCIDENT_A}#${closeSeq}`, {
      id: 'review-seeded',
      incidentId: INCIDENT_A,
      closeSeq,
      status: 'drafted',
      generatedBy: 'fallback',
      draft: { narrative: [], contributingFactors: [], wentWell: [], lessons: [lesson(c1, 'kept one'), lesson(stale, 'stale one'), lesson(c2, 'kept two')], elements: [], relationships: [], recommendations: [{ kind: 'repair', title: 'follows the stale lesson', endState: 'e', priority: 'p2', lessonIndex: 1 }, { kind: 'repair', title: 'follows kept two', endState: 'e', priority: 'p2', lessonIndex: 2 }], dropped: 0 },
      review: null,
      createdAt: new Date(T0),
    });

    await run(h, INCIDENT_A);

    const lessons = lessonsOf(await h.entries());
    expect(lessons.map((l) => l.title).sort()).toEqual(['kept one', 'kept two']);
    const review = h.reviews.get(`${INCIDENT_A}#${closeSeq}`)!.review!;
    expect(review.dropped).toBe(1);
    // The recommendation of the dropped lesson keeps no lesson; the other keeps its own.
    const keptTwo = lessons.find((l) => l.title === 'kept two')!;
    expect(h.improvements[0].items.map((i) => [i.title, i.sourceEntryId])).toEqual([['follows the stale lesson', null], ['follows kept two', keptTwo.id]]);
  });
});

describe('OrgLearningService.run: beliefs that evolve (US2)', () => {
  /** Incident A learned with no model: one lesson about checkout-api. */
  async function withFirstLesson(): Promise<{ h: Harness; first: MemoryEntry }> {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await run(h, INCIDENT_A);
    const [first] = lessonsOf(await h.entries());
    h.config.orgLearning.useModel = true;
    return { h, first };
  }
  function secondIncident(h: Harness): { b: Room; claim: number } {
    const b = h.room(INCIDENT_B, 'checkout-api 5xx again');
    const claim = b.admitted('checkout-api ran out of pool connections during the sale');
    b.close();
    return { b, claim };
  }

  it('two incidents that support the same conclusion about the same subject leave ONE lesson, resting on both (SC-003)', async () => {
    const { h, first } = await withFirstLesson();
    const { b, claim } = secondIncident(h);
    synthesizeLearningReview.mockImplementation(async (_model: unknown, input: { knownBeliefs: Array<{ ref: string; title: string }> }) => {
      // The belief from incident A was offered to the model, by ref, not by id.
      expect(input.knownBeliefs).toEqual([expect.objectContaining({ ref: 'B1', title: first.title, maturity: 'seedling', subject: { type: 'service', key: 'checkout-api' } })]);
      return modelDraft([draftLesson([claim], { relatesTo: { ref: 'B1', relation: 'confirms', reason: 'the same exhaustion under load' } })]);
    });

    await run(h, INCIDENT_B);

    const lessons = lessonsOf(await h.entries());
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      id: first.id,
      // The text is untouched.
      title: first.title,
      summary: first.summary,
      sourceIncidentIds: [INCIDENT_A, INCIDENT_B],
      confidence: 'established',
    });
    expect(lessons[0].evidence!.map((e) => e.incidentId)).toEqual([INCIDENT_A, INCIDENT_B]);
    expect((await h.store.listEvents(TENANT, first.id)).map((e) => e.eventType)).toEqual(['memory.entry.created', 'memory.entry.corroborated']);
    const review = h.reviews.get(`${INCIDENT_B}#${closingSeqOf(b.timeline)}`)!.review!;
    expect(review.lessons).toEqual([expect.objectContaining({ entryId: first.id, outcome: 'corroborated', relatesTo: { entryId: first.id, title: first.title, relation: 'confirms', reason: 'the same exhaustion under load' } })]);
    expect((b.of('memory.learned')[0].payload as { lessons: unknown[] }).lessons).toEqual([expect.objectContaining({ entryId: first.id, outcome: 'corroborated' })]);
  });

  it('a later incident that contradicts an untouched seedling replaces it: a new linked lesson, the old one retired and still readable', async () => {
    const { h, first } = await withFirstLesson();
    const { b, claim } = secondIncident(h);
    synthesizeLearningReview.mockResolvedValue(
      modelDraft([draftLesson([claim], { title: 'the pool is not the limit', statement: 'The orders database saturates before the pool does.', relatesTo: { ref: 'B1', relation: 'contradicts', reason: 'the database saturated first' } })]),
    );

    await run(h, INCIDENT_B);

    const all = lessonsOf(await h.entries());
    const replacement = all.find((l) => l.id !== first.id)!;
    expect(replacement).toMatchObject({ title: 'the pool is not the limit', status: 'active', sourceIncidentIds: [INCIDENT_B] });
    expect(await h.store.getById(TENANT, first.id)).toMatchObject({ status: 'downgraded', supersededBy: replacement.id });
    expect(await h.store.listLinks(TENANT, [first.id])).toEqual([expect.objectContaining({ fromEntryId: replacement.id, toEntryId: first.id, relation: 'contradicts', reason: 'the database saturated first', incidentId: INCIDENT_B })]);
    expect(h.reviews.get(`${INCIDENT_B}#${closingSeqOf(b.timeline)}`)!.review!.lessons[0]).toMatchObject({ entryId: replacement.id, outcome: 'superseded' });
  });

  it('a belief a person corrected is never rewritten or retired: the contradiction is linked and it reads as contested, still active', async () => {
    const { h, first } = await withFirstLesson();
    await h.store.correct(TENANT, first.id, 'u-dana', { summary: 'A person rewrote this, deliberately.' });
    const { b, claim } = secondIncident(h);
    synthesizeLearningReview.mockResolvedValue(
      modelDraft([
        draftLesson([claim], { title: 'the pool is not the limit', statement: 'The orders database saturates before the pool does.', relatesTo: { ref: 'B1', relation: 'contradicts', reason: 'the database saturated first' } }),
      ]),
    );

    await run(h, INCIDENT_B);

    const corrected = (await h.store.getById(TENANT, first.id))!;
    expect(corrected).toMatchObject({ status: 'active', summary: 'A person rewrote this, deliberately.', humanCorrected: true });
    expect(corrected.supersededBy ?? null).toBeNull();
    expect(h.reviews.get(`${INCIDENT_B}#${closingSeqOf(b.timeline)}`)!.review!.lessons[0].outcome).toBe('contested');
    // Never `conflicted`: that status would take the belief out of retrieval and put a human gate back.
    expect((await h.entries()).some((e) => e.status === 'conflicted')).toBe(false);
    expect((await h.store.listActive(TENANT)).map((e) => e.id)).toContain(first.id);
  });

  it('a refinement by a later incident keeps the previous wording in the belief\'s history', async () => {
    const { h, first } = await withFirstLesson();
    const { claim } = secondIncident(h);
    synthesizeLearningReview.mockResolvedValue(
      modelDraft([draftLesson([claim], { title: 'checkout-api exhausts its pool during sales', statement: 'The pool runs out when a sale doubles concurrency.', relatesTo: { ref: 'B1', relation: 'refines', reason: 'narrower condition' } })]),
    );

    await run(h, INCIDENT_B);

    const refined = (await h.store.getById(TENANT, first.id))!;
    expect(refined).toMatchObject({ title: 'checkout-api exhausts its pool during sales', sourceIncidentIds: [INCIDENT_A, INCIDENT_B] });
    const revised = (await h.store.listEvents(TENANT, first.id)).find((e) => e.eventType === 'memory.entry.revised')!;
    expect(revised.payload['previous']).toEqual({ title: first.title, summary: first.summary });
    expect(lessonsOf(await h.entries())).toHaveLength(1);
  });

  it('gives every belief offered to the incident an outcome: helped, wrong, or did not apply (FR-025)', async () => {
    const { h, first } = await withFirstLesson();
    const wrongOne = await h.store.createManual(TENANT, { subjectType: 'service', subjectKey: 'checkout-api', title: 'the cache is the limit', summary: 'checkout-api is limited by its cache', tags: ['checkout-api', 'cache'], sourceIncidentIds: [] }, 'u-dana', 'Dana Ops');
    const unrelated = await h.store.createManual(TENANT, { subjectType: 'runbook', subjectKey: 'pager', title: 'page the owner', summary: 'page the database owner first', tags: ['pager'] }, 'u-dana', 'Dana Ops');
    for (const entry of [first, wrongOne, unrelated]) await h.store.recordCitation(TENANT, entry.id, INCIDENT_B, 'room-open');
    const { claim } = secondIncident(h);
    synthesizeLearningReview.mockImplementation(async (_model: unknown, input: { knownBeliefs: Array<{ ref: string; title: string }> }) => {
      const ref = (title: string): string => input.knownBeliefs.find((b) => b.title === title)!.ref;
      return modelDraft([
        draftLesson([claim], { relatesTo: { ref: ref(first.title), relation: 'confirms', reason: 'same pattern' } }),
        draftLesson([claim], { lens: 'architecture', title: 'the cache is not the limit', statement: 'The cache stayed healthy while the pool ran out.', relatesTo: { ref: ref('the cache is the limit'), relation: 'contradicts', reason: 'the cache was healthy' } }),
      ]);
    });

    await run(h, INCIDENT_B);

    const offered = await h.store.findCitations(TENANT, { citingIncidentId: INCIDENT_B });
    expect(new Map(offered.map((c) => [c.entryId, c.outcome]))).toEqual(new Map([[first.id, 'helped'], [wrongOne.id, 'wrong'], [unrelated.id, 'did_not_apply']]));
    // A hand-written belief is contested, never superseded.
    expect((await h.store.getById(TENANT, wrongOne.id))!.status).toBe('active');

    // R7, a belief never confirms itself: the belief was OFFERED to this
    // incident, so the incident is a helpful use of it, not a new supporting
    // incident. Nothing was added to it and its maturity did not advance from
    // support (one helpful use makes it growing, by the published rule).
    const confirmed = (await h.store.getById(TENANT, first.id))!;
    expect(confirmed.sourceIncidentIds).toEqual([INCIDENT_A]);
    expect(confirmed.evidence!.map((e) => e.incidentId)).toEqual([INCIDENT_A]);
    expect(confirmed.confidence).toBe('unconfirmed');
    expect((await h.store.listEvents(TENANT, first.id)).map((e) => e.eventType)).toEqual(['memory.entry.created']);
    const review = [...h.reviews.values()].find((r) => r.incidentId === INCIDENT_B)!.review!;
    expect(review.lessons[0]).toMatchObject({ entryId: first.id, outcome: 'corroborated' });
  });

  it('a belief never confirms itself: the incident\'s own lesson, offered back on a reopen, gets no outcome', async () => {
    const { h, first } = await withFirstLesson();
    h.config.orgLearning.useModel = false;
    await h.store.recordCitation(TENANT, first.id, INCIDENT_A, 'query');
    const a = h.room(INCIDENT_A);
    a.append('status.changed', { status: 'investigating' });
    a.close();

    await run(h, INCIDENT_A);

    expect((await h.store.listCitations(TENANT, first.id))[0].outcome).toBeNull();
  });
});

describe('OrgLearningService.getLearning (contracts/rest.md section 2)', () => {
  it('none: the incident was never closed', async () => {
    const h = harness();
    h.room(INCIDENT_A).admitted('checkout-api pool exhaustion caused the 5xx');
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toEqual({ status: 'none' });
  });

  it('pending: closed, and the pass has not finished (no marker yet, or the draft is still being applied)', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    const closeSeq = a.close();
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toEqual({ status: 'pending' });

    h.reviews.set(`${INCIDENT_A}#${closeSeq}`, { id: 'r', incidentId: INCIDENT_A, closeSeq, status: 'drafted', generatedBy: 'model', draft: {} as never, review: null, createdAt: new Date(T0) });
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toEqual({ status: 'pending' });
  });

  it.each([
    ['nothing was in the main context', { result: 'empty' }, 'nothing-admitted'],
    ['learning is switched off', { result: 'disabled' }, 'disabled'],
    ['the room was a demo', { result: 'skipped-synthetic' }, 'demo'],
    ['the incident was closed before the learning cycle existed (a marker with no result)', {}, 'before-feature'],
  ])('empty, with the reason, when %s', async (_name, marker, reason) => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    const closeSeq = a.close();
    a.append('memory.extraction.started', { at: at(1) }, 'system');
    a.append('memory.extraction.completed', { at: at(2), closeSeq, ...marker }, 'system');
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toEqual({ status: 'empty', reason });
  });

  it('empty with the demo reason for a synthetic room, whatever its old marker says', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.append('demo.marked', { synthetic: true }, 'system');
    const closeSeq = a.close();
    a.append('memory.extraction.completed', { at: at(2), closeSeq }, 'system');
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toEqual({ status: 'empty', reason: 'demo' });
  });

  it('complete: the stored review in the documented shape, with the incident\'s display id', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    const closeSeq = a.close();
    await run(h, INCIDENT_A);

    const result = await h.service.getLearning('acme', TENANT, INCIDENT_A);

    expect(result.status).toBe('complete');
    expect(LearningReviewSchema.parse(result.review)).toEqual(result.review);
    const [lesson] = lessonsOf(await h.entries());
    expect(result.review).toMatchObject({
      id: 'review-1',
      incidentId: INCIDENT_A,
      incidentDisplayId: 'Acme Co 12',
      closeSeq,
      generatedBy: 'fallback',
      createdAt: at(0),
      narrative: [],
      lessons: [
        {
          entryId: lesson.id,
          lens: 'stability',
          title: 'checkout-api pool exhaustion caused the 5xx',
          statement: 'checkout-api pool exhaustion caused the 5xx',
          subject: { type: 'service', key: 'checkout-api', label: 'checkout-api' },
          outcome: 'new',
          evidence: [{ seq: expect.any(Number), quote: 'checkout-api pool exhaustion caused the 5xx' }],
        },
      ],
      dropped: 0,
    });
    expect(Object.keys(result.review!.timings).sort()).toEqual(['acknowledgeMs', 'diagnoseMs', 'mitigateMs', 'resolveMs']);
  });

  it('after a reopen and a second close, the first close\'s review is not shown as the second\'s', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await run(h, INCIDENT_A);
    a.append('status.changed', { status: 'investigating' });
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toMatchObject({ status: 'complete' }); // still the latest close
    a.close();
    await expect(h.service.getLearning('acme', TENANT, INCIDENT_A)).resolves.toEqual({ status: 'pending' });
  });
});

// ── Review round 2026-10-02: what a live run with a real model and an
//    independent review found. ───────────────────────────────────────────────

describe('OrgLearningService: the live run (L1, L2, L3)', () => {
  /** A finding with NO resource, as the live incidents had: its derived subject is the incident itself. */
  function bare(room: Room, statement: string): number {
    const seq = room.stage(statement, null);
    room.admit(seq);
    return seq;
  }
  const element = (seqs: number[]) => ({ elements: [{ key: 'checkout-api', type: 'service', title: 'Checkout API Service', reasoning: 'named as the crash-looping service', evidenceSeqs: seqs }], relationships: [] });

  it('L1: two different lessons of one draft, same lens and subject, primary findings 3 and 5, are two entries', async () => {
    const h = harness();
    h.config.orgLearning.useModel = true;
    const b = h.room(INCIDENT_B);
    const c3 = bare(b, 'the canary gate passed a config with a database pool size of zero');
    const c5 = bare(b, 'the checkout-api page went to the platform rotation');
    b.close();
    synthesizeLearningReview.mockResolvedValue(
      modelDraft(
        [
          // The first also cites the finding the second is written from.
          draftLesson([c3, c5], { lens: 'response', title: 'The canary gate passes a config that crash-loops checkout-api', statement: 'The canary gate does not exercise the database pool, so a zero pool size passes it.' }),
          draftLesson([c5], { lens: 'response', title: 'Pages for checkout-api reach the wrong rotation', statement: 'The checkout-api alert routes to the platform rotation, not to the owning team.' }),
        ],
        { architecture: element([c3]) },
      ),
    );

    await run(h, INCIDENT_B);

    const lessons = lessonsOf(await h.entries());
    expect(lessons.map((l) => l.title).sort()).toEqual(['Pages for checkout-api reach the wrong rotation', 'The canary gate passes a config that crash-loops checkout-api']);
    for (const l of lessons) {
      expect((await h.store.listEvents(TENANT, l.id)).map((e) => e.eventType)).toEqual(['memory.entry.created']);
    }
    expect([...h.reviews.values()][0].review!.lessons.map((l) => l.outcome)).toEqual(['new', 'new']);

    // And a second run for the same close keeps them two, each its own.
    const before = JSON.stringify(await h.entries());
    await run(h, INCIDENT_B);
    expect(JSON.stringify(await h.entries())).toBe(before);
  });

  it('L2: a lesson whose findings name no resource is filed under the resource the draft establishes, not under the incident', async () => {
    const h = harness();
    h.config.orgLearning.useModel = true;
    const a = h.room(INCIDENT_A);
    const c1 = bare(a, 'a database pool size of zero crash-looped checkout-api');
    a.close();
    synthesizeLearningReview.mockResolvedValue(
      modelDraft([draftLesson([c1], { subject: { type: 'service', key: 'checkout-api' }, title: 'A database pool size of zero crash-loops checkout-api' })], { architecture: element([c1]) }),
    );

    await run(h, INCIDENT_A);

    const [lesson] = lessonsOf(await h.entries());
    expect(lesson).toMatchObject({ subjectType: 'service', subjectKey: 'checkout-api' });
    // A new resource is named by its own key, never by the model's display title.
    expect(h.observed[0].elements).toEqual([expect.objectContaining({ key: 'checkout-api', title: 'checkout-api', elementType: 'service' })]);
    expect(JSON.stringify(h.observed)).not.toContain('Checkout API Service');
  });

  /** Incident A taught one lesson about checkout-api, on the model path, with no resource on its finding. */
  async function incidentALearned(h: Harness): Promise<MemoryEntry> {
    h.config.orgLearning.useModel = true;
    const a = h.room(INCIDENT_A);
    const c1 = bare(a, 'a database pool size of zero crash-looped checkout-api');
    a.close();
    synthesizeLearningReview.mockResolvedValueOnce(
      modelDraft(
        [draftLesson([c1], { title: 'A database pool size of zero crash-loops checkout-api', statement: 'When the database pool size is zero, checkout-api fails its startup check and crash-loops.' })],
        { architecture: element([c1]) },
      ),
    );
    await run(h, INCIDENT_A);
    return lessonsOf(await h.entries())[0];
  }

  it('L3: a second incident whose model names no relation still corroborates the lesson that says the same thing, by embedding distance', async () => {
    const h = harness();
    // The fake embedder: both lessons about the zero pool size point the same way; the paging lesson does not.
    h.vectors.set('zero', [1, 0.05]);
    h.vectors.set('rotation', [0, 1]);
    const first = await incidentALearned(h);

    const b = h.room(INCIDENT_B, 'checkout-api crash-looping again');
    const c1 = bare(b, 'checkout-api crash-looped after the pool size was set to zero');
    const c2 = bare(b, 'the page went to the platform rotation');
    const closeSeq = b.close();
    synthesizeLearningReview.mockResolvedValueOnce(
      modelDraft(
        [
          // No relatesTo on either: the model said nothing, as in the live run.
          draftLesson([c1], { title: 'checkout-api crash-loops when its pool size is zero', statement: 'A zero database pool size makes checkout-api crash-loop on start.' }),
          draftLesson([c2], { lens: 'response', title: 'Pages for checkout-api reach the wrong rotation', statement: 'The alert routes to the platform rotation.' }),
        ],
        { architecture: element([c1]) },
      ),
    );

    await run(h, INCIDENT_B);

    const lessons = lessonsOf(await h.entries());
    expect(lessons).toHaveLength(2); // A's lesson, and the paging lesson: no twin of the first
    const corroborated = (await h.store.getById(TENANT, first.id))!;
    expect(corroborated).toMatchObject({ title: first.title, summary: first.summary, sourceIncidentIds: [INCIDENT_A, INCIDENT_B], confidence: 'established' });
    const event = (await h.store.listEvents(TENANT, first.id)).find((e) => e.eventType === 'memory.entry.corroborated')!;
    expect(String(event.payload['reason'])).toMatch(/^Matched automatically to an existing lesson about the same subject \(distance 0\.\d\d\)\.$/);
    const review = h.reviews.get(`${INCIDENT_B}#${closeSeq}`)!.review!;
    expect(review.lessons[0]).toMatchObject({ entryId: first.id, outcome: 'corroborated', relatesTo: { entryId: first.id, relation: 'confirms', reason: expect.stringMatching(/^Matched automatically/) } });
    expect(review.lessons[1]).toMatchObject({ outcome: 'new' });
    expect(review.lessons[1].relatesTo).toBeUndefined();
  });

  it('L3: with no embedder, near-identical wording about the same subject still matches; different wording does not', async () => {
    const h = harness(); // no vectors: every embed returns null
    const first = await incidentALearned(h);
    const b = h.room(INCIDENT_B);
    const c1 = bare(b, 'checkout-api crash-looped after the pool size was set to zero');
    const c2 = bare(b, 'the page went to the platform rotation');
    b.close();
    synthesizeLearningReview.mockResolvedValueOnce(
      modelDraft(
        [
          draftLesson([c1], { title: 'A database pool size of zero crash-loops checkout-api', statement: 'When the database pool size is zero, checkout-api crash-loops and fails its startup check.' }),
          draftLesson([c2], { lens: 'response', title: 'Pages for checkout-api reach the wrong rotation', statement: 'The alert routes to the platform rotation.' }),
        ],
        { architecture: element([c1]) },
      ),
    );

    await run(h, INCIDENT_B);

    expect((await h.store.getById(TENANT, first.id))!.sourceIncidentIds).toEqual([INCIDENT_A, INCIDENT_B]);
    const event = (await h.store.listEvents(TENANT, first.id)).find((e) => e.eventType === 'memory.entry.corroborated')!;
    expect(String(event.payload['reason'])).toMatch(/by shared wording/);
    expect(lessonsOf(await h.entries())).toHaveLength(2);
  });

  it('L3: a lesson beyond the merge distance is a lesson of its own, and the distance is the deployment\'s to set', async () => {
    const h = harness();
    h.vectors.set('zero', [1, 0]);
    h.vectors.set('saturates', [0.8, 0.6]); // cosine distance 0.2 from the first
    const first = await incidentALearned(h);
    h.config.orgLearning.mergeDistance = 0.1;
    const b = h.room(INCIDENT_B);
    const c1 = bare(b, 'the pool saturates under the sale');
    b.close();
    synthesizeLearningReview.mockResolvedValueOnce(modelDraft([draftLesson([c1], { title: 'The checkout-api pool saturates under load', statement: 'The pool saturates when concurrency doubles.' })], { architecture: element([c1]) }));

    await run(h, INCIDENT_B);

    expect((await h.store.getById(TENANT, first.id))!.sourceIncidentIds).toEqual([INCIDENT_A]);
    expect(lessonsOf(await h.entries())).toHaveLength(2);
  });

  it('L3: near-identical lessons within one draft are folded into the first, with the later one\'s finding as evidence', async () => {
    const h = harness();
    h.config.orgLearning.useModel = true;
    h.vectors.set('zero', [1, 0]);
    const a = h.room(INCIDENT_A);
    const c1 = bare(a, 'a database pool size of zero crash-looped checkout-api');
    const c2 = bare(a, 'checkout-api failed its startup check with a pool of zero');
    a.close();
    synthesizeLearningReview.mockResolvedValueOnce(
      modelDraft(
        [
          draftLesson([c1], { title: 'A database pool size of zero crash-loops checkout-api', statement: 'A zero pool size crash-loops checkout-api.' }),
          draftLesson([c2], { title: 'checkout-api cannot start with a pool size of zero', statement: 'With a pool of zero, checkout-api fails its startup check.' }),
        ],
        { architecture: element([c1]) },
      ),
    );

    await run(h, INCIDENT_A);

    const lessons = lessonsOf(await h.entries());
    expect(lessons).toHaveLength(1);
    expect(lessons[0].title).toBe('A database pool size of zero crash-loops checkout-api');
    expect(lessons[0].evidence!.map((e) => e.seq)).toEqual([c1, c2]);
  });
});

describe('OrgLearningService: review findings (R2, R3, R8, isNew, gate)', () => {
  it('R2, a second close on the model path: a belief this incident only corroborated is never reworded by it', async () => {
    const h = harness();
    // Incident A, no model: the belief, in A's words.
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await run(h, INCIDENT_A);
    const [first] = lessonsOf(await h.entries());

    // Incident B corroborates it on its first close.
    h.config.orgLearning.useModel = true;
    const b = h.room(INCIDENT_B);
    const c1 = b.admitted('checkout-api ran out of pool connections during the sale');
    b.close();
    synthesizeLearningReview.mockResolvedValueOnce(modelDraft([draftLesson([c1], { relatesTo: { ref: 'B1', relation: 'confirms', reason: 'same exhaustion' } })]));
    await run(h, INCIDENT_B);
    expect((await h.store.getById(TENANT, first.id))!.sourceIncidentIds).toEqual([INCIDENT_A, INCIDENT_B]);

    // B is reopened and closed again; this time the model writes its own lesson, with no relation, in its own words.
    b.append('status.changed', { status: 'investigating' });
    const secondClose = b.close();
    synthesizeLearningReview.mockResolvedValueOnce(modelDraft([draftLesson([c1], { title: 'Sales exhaust the checkout-api pool', statement: 'A wording only incident B would use.' })]));
    await run(h, INCIDENT_B);

    const after = (await h.store.getById(TENANT, first.id))!;
    expect(after).toMatchObject({ title: first.title, summary: first.summary });
    expect((await h.store.listEvents(TENANT, first.id)).map((e) => e.eventType)).toEqual(['memory.entry.created', 'memory.entry.corroborated']);
    expect(lessonsOf(await h.entries())).toHaveLength(1);
    expect(h.reviews.get(`${INCIDENT_B}#${secondClose}`)!.review!.lessons[0]).toMatchObject({ entryId: first.id, outcome: 'corroborated' });
  });

  it('R3: a finding withdrawn while the model was thinking is not written, although the model was shown it', async () => {
    const h = harness();
    h.config.orgLearning.useModel = true;
    const a = h.room(INCIDENT_A);
    const kept = a.admitted('checkout-api pool exhaustion caused the 5xx');
    const withdrawn = a.admitted('orders-db ran out of connections', 'orders-db');
    const closeSeq = a.close();
    synthesizeLearningReview.mockImplementation(async (_model: unknown, input: { claims: Array<{ seq: number }> }) => {
      // Admission was sampled before this call: the model is shown both.
      expect(input.claims.map((c) => c.seq)).toEqual([kept, withdrawn]);
      a.withdraw(withdrawn); // ...and one is withdrawn during the two minutes
      return modelDraft([
        draftLesson([kept]),
        draftLesson([withdrawn], { subject: { type: 'service', key: 'orders-db' }, title: 'orders-db runs out of connections', statement: 'orders-db exhausts its connections under retry load.' }),
      ]);
    });

    await run(h, INCIDENT_A);

    const lessons = lessonsOf(await h.entries());
    expect(lessons.map((l) => l.subjectKey)).toEqual(['checkout-api']);
    expect(JSON.stringify(await h.entries())).not.toContain('orders-db');
    const review = h.reviews.get(`${INCIDENT_A}#${closeSeq}`)!.review!;
    expect(review.lessons).toHaveLength(1);
    expect(review.dropped).toBe(1);
  });

  it('R3, withdrawal during a reopen: the first close\'s lesson is retired when its finding is withdrawn before the second close, and not learned again', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    const c1 = a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await run(h, INCIDENT_A);
    const [lesson] = lessonsOf(await h.entries());
    expect(lesson.status).toBe('active');

    // Reopened: the detector's bus path does not act on an open incident.
    a.append('status.changed', { status: 'investigating' });
    a.withdraw(c1);
    const c2 = a.admitted('checkout-api retries amplified the database load');
    const secondClose = a.close();

    await run(h, INCIDENT_A);

    const retired = (await h.store.getById(TENANT, lesson.id))!;
    expect(retired.status).toBe('downgraded');
    const active = (await h.store.listActive(TENANT)).filter((e) => e.kind === 'lesson');
    expect(active.map((l) => l.evidence![0].seq)).toEqual([c2]);
    expect(h.reviews.get(`${INCIDENT_A}#${secondClose}`)!.review!.lessons.map((l) => l.evidence[0].seq)).toEqual([c2]);
  });

  it('R3, withdrawal during a reopen: a belief another incident also supports loses that finding and stands', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    await run(h, INCIDENT_A);
    const [belief] = lessonsOf(await h.entries());
    const b = h.room(INCIDENT_B);
    const c1 = b.admitted('checkout-api pool exhaustion caused the 5xx'); // the same thing: corroborates
    b.admitted('orders-db ran out of connections', 'orders-db');
    b.close();
    await run(h, INCIDENT_B);
    expect((await h.store.getById(TENANT, belief.id))!.sourceIncidentIds).toEqual([INCIDENT_A, INCIDENT_B]);

    b.append('status.changed', { status: 'investigating' });
    b.withdraw(c1);
    b.close();
    await run(h, INCIDENT_B);

    const after = (await h.store.getById(TENANT, belief.id))!;
    expect(after).toMatchObject({ status: 'active', sourceIncidentIds: [INCIDENT_A] });
    expect(after.evidence!.find((e) => e.incidentId === INCIDENT_B)).toMatchObject({ admitted: false });
  });

  it('a gate that cannot be read fails the pass instead of being read as "gate off"', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    // Staged, never admitted: with the gate read as off, this would be written.
    a.stage('WAITING-THEORY the cache was the real cause', a.finding('cache looked odd', 'cache'));
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    a.close();
    h.admission.effectiveGate.mockRejectedValue(new Error('settings table unavailable'));

    await expect(run(h, INCIDENT_A)).rejects.toThrow('settings table unavailable');
    expect(await h.entries()).toEqual([]);
    expect(h.reviews.size).toBe(0);
  });

  it('stamps what it records on the architecture map with the close, so a retried pass still counts its own new assumptions', async () => {
    const h = harness();
    const a = h.room(INCIDENT_A);
    a.admitted('checkout-api pool exhaustion caused the 5xx');
    const closeSeq = a.close();
    await run(h, INCIDENT_A);
    expect(h.observed[0]).toMatchObject({ incidentId: INCIDENT_A, closeSeq });
  });
});
