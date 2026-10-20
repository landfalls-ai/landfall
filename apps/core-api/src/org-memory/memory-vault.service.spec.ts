// memory-vault.service.spec.ts: specs/20261002-second-brain-vault (tasks B2
// and B3, contracts/vault.md sections 2 and 3). The vault service over the
// REAL presenter, read service, in-memory store and renderer. What is faked is
// what sits outside the brain: the incident rows, the stored reviews, the
// architecture picture and its evidence, the improvements list, the audit
// sink. So the files asserted here are the files a member downloads.
import { randomUUID } from 'node:crypto';
import { unzipSync, strFromU8 } from 'fflate';
import { InMemoryMemoryRetriever, InMemoryMemoryStore, type MemoryEvidenceItem, type MemoryWrite } from '@landfall/org-memory';
import { hasUuid, linksOf, type VaultFile } from '@landfall/brain-vault';
import type { Improvement } from '@landfall/contracts';
import { MemoryEntryPresenter } from './memory-entry-presenter';
import { OrgMemoryReadService } from './org-memory-read.service';
import type { StoredLearningReview } from './learning-review.store';
import { MemoryVaultService, VAULT_CACHE_MAX, VAULT_CACHE_MAX_BYTES, VAULT_CACHE_TTL_MS, type VaultPageResponse } from './memory-vault.service';

interface IncidentRow {
  id: string;
  number: number;
  title: string | null;
  status: string | null;
  createdAt: Date;
  metrics: { openedAt: Date | null; resolvedAt: Date | null } | null;
}
const INCIDENTS = new Map<string, IncidentRow>();
/** Incident ids that carry the demo marker on their timeline. */
const DEMO = new Set<string>();

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  Prisma: {},
  orgByTenantId: async () => ({ name: 'Acme', slug: 'acme' }),
  withTenant: async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      incident: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.flatMap((id) => (INCIDENTS.has(id) ? [INCIDENTS.get(id)] : [])) },
      timelineEvent: {
        findMany: async ({ where }: { where: { incidentId: { in: string[] } } }) =>
          where.incidentId.in.filter((id) => DEMO.has(id)).map((incidentId) => ({ incidentId, type: 'demo.marked', payload: { synthetic: true } })),
      },
    }),
}));
jest.mock('@landfall/observability', () => ({ AuditService: class {} }));
jest.mock('../architecture-map/architecture-map.service', () => ({ ArchitectureMapService: class {} }));

const TENANT = 't-acme';
const ACTOR = 'system:learning';
const PRISMA = {} as never;

function incident(number: number, title: string, at = '2026-09-20T14:00:00.000Z'): string {
  const id = randomUUID();
  INCIDENTS.set(id, { id, number, title, status: 'resolved', createdAt: new Date(at), metrics: { openedAt: new Date(at), resolvedAt: new Date(Date.parse(at) + 3_300_000) } });
  return id;
}
const evidence = (incidentId: string, seq: number, quote: string, at = '2026-09-20T14:05:00.000Z'): MemoryEvidenceItem => ({ incidentId, seq, quote, at });

function lesson(id: string, incidentId: string, seq: number, over: Partial<Extract<MemoryWrite, { kind: 'create' }>> = {}): MemoryWrite {
  return {
    kind: 'create',
    entryId: id,
    subjectType: 'service',
    subjectKey: 'checkout-api',
    tags: ['checkout'],
    title: 'checkout-api exhausts its pool',
    summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
    confidence: 'unconfirmed',
    sourceIncidentId: incidentId,
    sourceClaimRef: { incidentId, seq },
    learned: { lens: 'stability', reasoning: 'The finding ties the 5xx to the pool.', evidence: [evidence(incidentId, seq, 'pool exhausted under load')] },
    ...over,
  };
}

function review(incidentId: string, closeSeq: number, over: Partial<StoredLearningReview> & { body?: Record<string, unknown> } = {}): StoredLearningReview {
  const { body, ...rest } = over;
  return {
    id: randomUUID(),
    incidentId,
    closeSeq,
    status: 'complete',
    generatedBy: 'model',
    draft: {} as never,
    createdAt: new Date('2026-09-20T15:10:00.000Z'),
    review: {
      narrative: [{ text: 'The pool ran out under load.', evidence: [{ seq: 7, quote: 'pool exhausted under load' }] }],
      contributingFactors: [],
      wentWell: [],
      timings: { acknowledgeMs: 60_000, diagnoseMs: 600_000, mitigateMs: 900_000, resolveMs: 3_300_000 },
      lessons: [],
      architecture: { elements: [], relationships: [] },
      recommendations: [],
      dropped: 0,
      ...body,
    } as never,
    ...rest,
  };
}

function improvement(sourceIncidentId: string, over: Partial<Improvement> = {}): Improvement {
  return {
    id: randomUUID(),
    title: 'Raise the pool floor',
    kind: 'prevent',
    endState: 'A deploy cannot go below the floor.',
    priority: 'p1',
    status: 'open',
    ownerName: null,
    linkUrl: null,
    sourceIncidentId,
    sourceIncidentDisplayId: 'Acme 12',
    sourceEntryId: null,
    sourceEntryTitle: null,
    createdAt: '2026-09-20T15:10:00.000Z',
    statusChangedAt: null,
    statusChangedBy: null,
    ...over,
  };
}

function setup() {
  INCIDENTS.clear();
  DEMO.clear();
  const store = new InMemoryMemoryStore();
  const read = new OrgMemoryReadService(store, new InMemoryMemoryRetriever(store));
  const presenter = new MemoryEntryPresenter(PRISMA, read, store);
  const world = {
    reviews: [] as StoredLearningReview[],
    improvements: [] as Improvement[],
    picture: { nodes: [] as Array<Record<string, unknown>>, edges: [] as Array<Record<string, unknown>> },
    elements: [] as Array<Record<string, unknown>>,
    architectureEvidence: [] as Array<Record<string, unknown>>,
  };
  const reviews = { listComplete: jest.fn(async () => world.reviews) };
  const architecture = { getPicture: jest.fn(async () => world.picture) };
  const architectureStore = { listActiveElements: jest.fn(async () => world.elements), listEvidence: jest.fn(async () => world.architectureEvidence) };
  const improvements = { list: jest.fn(async () => world.improvements) };
  const audit = { record: jest.fn(async () => undefined) };
  const config = { webBaseUrl: 'https://app.landfalls.ai' };
  const service = new MemoryVaultService(PRISMA, config as never, store, presenter, reviews as never, architecture as never, architectureStore as never, improvements as never, audit as never);
  return { store, presenter, service, world, reviews, architecture, architectureStore, improvements, audit };
}

const file = (files: VaultFile[], path: string): VaultFile => {
  const found = files.find((f) => f.path === path);
  if (!found) throw new Error(`no such file: ${path}\n${files.map((f) => f.path).join('\n')}`);
  return found;
};

/** A brain with one reviewed incident, one lesson from it, a resource with a dependency, and an improvement. */
async function populated() {
  const ctx = setup();
  const a = incident(12, 'Checkout 5xx');
  const lessonId = randomUUID();
  await ctx.store.applyWrite(TENANT, lesson(lessonId, a, 7), ACTOR);
  const [checkout, db, edge] = [randomUUID(), randomUUID(), randomUUID()];
  ctx.world.picture = {
    nodes: [
      { id: checkout, key: 'checkout-api', type: 'service', title: 'Checkout API', confidence: 'unconfirmed', humanCorrected: false, origins: ['incident'], assumed: true, evidenceCount: 1, incidentCount: 1, lastObservedAt: '2026-09-20T15:10:00.000Z' },
      { id: db, key: 'orders-db', type: 'data_store', title: 'Orders DB', confidence: 'established', humanCorrected: false, origins: ['aws'], assumed: false, evidenceCount: 0, incidentCount: 0, lastObservedAt: '2026-09-01T00:00:00.000Z' },
    ],
    edges: [{ id: edge, from: checkout, to: db, type: 'depends_on', origins: ['incident'], assumed: true, evidenceCount: 1, incidentCount: 1, lastObservedAt: '2026-09-20T15:10:00.000Z' }],
  };
  ctx.world.elements = [
    { id: checkout, summary: 'Takes payment.', createdAt: '2026-09-20T15:10:00.000Z' },
    { id: db, summary: '', createdAt: '2026-09-01T00:00:00.000Z' },
  ];
  ctx.world.architectureEvidence = [
    { id: randomUUID(), tenantId: TENANT, targetType: 'element', targetId: checkout, incidentId: a, seq: 7, quote: 'pool exhausted under load', reasoning: 'Names the service.', sourceId: null, at: '2026-09-20T14:05:00.000Z', createdAt: '2026-09-20T15:10:00.000Z' },
    { id: randomUUID(), tenantId: TENANT, targetType: 'relationship', targetId: edge, incidentId: a, seq: 9, quote: 'checkout-api waits on orders-db', reasoning: 'Names both.', sourceId: null, at: '2026-09-20T14:09:00.000Z', createdAt: '2026-09-20T15:10:00.000Z' },
  ];
  const improvementRow = improvement(a, { sourceEntryId: lessonId, sourceEntryTitle: 'checkout-api exhausts its pool' });
  ctx.world.improvements = [improvementRow];
  ctx.world.reviews = [
    review(a, 40, {
      body: {
        lessons: [{ entryId: lessonId, lens: 'stability', title: 'checkout-api exhausts its pool', statement: 's', reasoning: 'r', subject: { type: 'service', key: 'checkout-api', label: 'Checkout API' }, outcome: 'new', evidence: [{ seq: 7, quote: 'pool exhausted under load' }] }],
        architecture: {
          elements: [{ elementId: checkout, key: 'checkout-api', type: 'service', title: 'Checkout API', reasoning: 'Named.', isNew: true, evidence: [{ seq: 7, quote: 'pool exhausted under load' }] }],
          relationships: [{ relationshipId: edge, fromTitle: 'Checkout API', toTitle: 'Orders DB', reasoning: 'Waits on it.', isNew: true, evidence: [{ seq: 9, quote: 'checkout-api waits on orders-db' }] }],
        },
        recommendations: [{ improvementId: improvementRow.id, kind: 'prevent', title: 'Raise the pool floor', endState: 'A deploy cannot go below the floor.', priority: 'p1' }],
      },
    }),
  ];
  return { ...ctx, a, lessonId, checkout, db, edge, improvementRow };
}

const LESSON_PATH = 'lessons/checkout-api exhausts its pool.md';
const INCIDENT_PATH = 'incidents/Acme 12 Checkout 5xx.md';

describe('MemoryVaultService.vault: the brain assembled and rendered', () => {
  it('renders a lesson, its incident, its resource and its improvement, linked to each other', async () => {
    const { service, a, lessonId } = await populated();
    const { files, index, org, generatedAt } = await service.vault('acme', TENANT, { ids: 'include', fresh: true });

    expect(org).toEqual({ slug: 'acme', name: 'Acme' });
    expect(Number.isNaN(Date.parse(generatedAt))).toBe(false);
    const lessonPage = file(files, LESSON_PATH);
    expect(lessonPage.content).toContain('> pool exhausted under load');
    expect(lessonPage.content).toContain(`[[incidents/Acme 12 Checkout 5xx#^ev-7|Acme 12, finding 7]]`);
    expect(lessonPage.content).toContain('resource: "[[resources/checkout-api|Checkout API]]"');
    expect(lessonPage.content).toContain(`landfall_id: "${lessonId}"`);
    expect(lessonPage.content).toContain('- 2026');
    expect(lessonPage.content).toContain('Learned from Acme 12.');

    const incidentPage = file(files, INCIDENT_PATH);
    expect(incidentPage.content).toContain('1. The pool ran out under load.');
    expect(incidentPage.content).toContain('> [!quote] Finding 7');
    expect(incidentPage.content).toContain('\n^ev-7\n');
    expect(incidentPage.content).toContain('\n^ev-9\n');
    expect(incidentPage.content).toContain('- [[lessons/checkout-api exhausts its pool|checkout-api exhausts its pool]] (stability, new)');
    expect(incidentPage.content).toContain('- [[improvements/Raise the pool floor|Raise the pool floor]] (prevent, p1)');
    expect(incidentPage.content).toContain('opened: 2026-09-20');

    const resource = file(files, 'resources/checkout-api.md');
    expect(resource.content).toContain('Takes payment.');
    expect(resource.content).toContain('### [[resources/orders-db|Orders DB]]');
    expect(resource.content).toContain('[[incidents/Acme 12 Checkout 5xx#^ev-9|Acme 12, finding 9]]');
    expect(file(files, 'resources/orders-db.md').content).toContain('**Known:** from the aws inventory.');

    const improvementPage = file(files, 'improvements/Raise the pool floor.md');
    expect(improvementPage.content).toContain('lesson: "[[lessons/checkout-api exhausts its pool|checkout-api exhausts its pool]]"');

    expect(index.lessons[LESSON_PATH]).toBe(lessonId);
    expect(index.incidents[INCIDENT_PATH]).toBe(a);
    expect(linksOf(files)).toEqual(expect.arrayContaining([{ from: LESSON_PATH, to: INCIDENT_PATH }, { from: INCIDENT_PATH, to: LESSON_PATH }]));
  });

  it('keeps a retired lesson and leaves a deleted one out', async () => {
    const { store, service } = setup();
    const a = incident(3, 'First');
    const [kept, retired, deleted] = [randomUUID(), randomUUID(), randomUUID()];
    await store.applyWrite(TENANT, lesson(kept, a, 1, { title: 'kept lesson' }), ACTOR);
    await store.applyWrite(TENANT, lesson(retired, a, 2, { title: 'retired lesson', subjectKey: 'orders-db' }), ACTOR);
    await store.applyWrite(TENANT, lesson(deleted, a, 3, { title: 'deleted lesson', subjectKey: 'cdn' }), ACTOR);
    await store.downgrade(TENANT, retired, { reason: 'no longer true', actor: 'user:u-dana', actorName: 'Dana Ops' });
    await store.delete(TENANT, deleted, 'u-dana');

    const { files } = await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    expect(files.some((f) => f.path === 'lessons/kept lesson.md')).toBe(true);
    const page = file(files, 'lessons/retired lesson.md');
    expect(page.content).toContain('maturity: retired');
    expect(page.content).toContain('> [!warning] Retired');
    expect(page.content).toContain('Retired: no longer true');
    expect(files.some((f) => f.path.includes('deleted lesson'))).toBe(false);
  });

  it('takes the newest complete review of an incident', async () => {
    const { service, world } = setup();
    const a = incident(5, 'Reopened');
    // `listComplete` answers newest close first within an incident.
    world.reviews = [
      review(a, 90, { body: { narrative: [{ text: 'The second close.', evidence: [] }] } }),
      review(a, 40, { body: { narrative: [{ text: 'The first close.', evidence: [] }] } }),
    ];
    const { files } = await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    const page = file(files, 'incidents/Acme 5 Reopened.md');
    expect(page.content).toContain('The second close.');
    expect(page.content).not.toContain('The first close.');
  });

  it('puts nothing from a demo room into the vault (FR-008)', async () => {
    const { service, store, world, a, checkout, lessonId } = await populated();
    const demo = incident(99, 'Practice: cascading failure');
    DEMO.add(demo);
    world.reviews.push(review(demo, 10, { body: { narrative: [{ text: 'A scripted finding.', evidence: [{ seq: 1, quote: 'scripted quote from the sandbox' }] }] } }));
    world.improvements.push(improvement(demo, { title: 'An improvement from the sandbox' }));
    world.architectureEvidence.push({ id: randomUUID(), tenantId: TENANT, targetType: 'element', targetId: checkout, incidentId: demo, seq: 1, quote: 'scripted quote from the sandbox', reasoning: 'x', sourceId: null, at: '2026-09-21T00:00:00.000Z', createdAt: '2026-09-21T00:00:00.000Z' });
    // A lesson reaches the vault through the brain, not through a review. So:
    // a real lesson that a demo room also "supported" and was offered to, and
    // a lesson only a demo room taught.
    await store.applyWrite(TENANT, { kind: 'corroborate', entryId: lessonId, evidence: [evidence(demo, 2, 'the sandbox pool ran dry too')], sourceIncidentId: demo, sourceClaimRef: { incidentId: demo, seq: 2 } }, ACTOR);
    await store.recordCitation(TENANT, lessonId, demo, 'room-open');
    await store.recordCitationOutcome(TENANT, lessonId, demo, 'helped');
    await store.applyWrite(TENANT, lesson(randomUUID(), demo, 3, { title: 'A lesson only the practice room taught', subjectKey: 'practice', learned: { lens: 'response', reasoning: 'Scripted.', evidence: [evidence(demo, 3, 'a scripted sandbox finding')] } }), ACTOR);

    const { files, index } = await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    expect(Object.values(index.incidents)).toEqual([a]);
    for (const f of files) {
      expect(f.content).not.toContain('sandbox');
      expect(f.content).not.toContain('Practice: cascading failure');
      expect(f.content).not.toContain('Acme 99');
      expect(f.content).not.toContain('practice room');
      expect(f.path).not.toContain('Acme 99');
      expect(f.path).not.toContain('practice room');
    }
    // The real lesson is still there, resting on the real incident alone.
    expect(Object.values(index.lessons)).toEqual([lessonId]);
    const page = file(files, LESSON_PATH).content;
    expect(page).toContain('incident_count: 1');
    expect(page).toContain('evidence_count: 1');
    expect(page).toContain('uses: 0');
    expect(page).toContain('Rests on 1 incident and 1 finding. Not offered to a later incident yet.');
    expect(page).toContain('> pool exhausted under load');
    expect(page).not.toContain('Supported again');
  });

  it('leaves out an entry that has expired, as the member list does, and keeps a retired one', async () => {
    const { service, store } = setup();
    const a = incident(3, 'First');
    const retired = randomUUID();
    await store.applyWrite(TENANT, lesson(retired, a, 2, { title: 'retired lesson' }), ACTOR);
    await store.downgrade(TENANT, retired, { reason: 'no longer true', actor: 'user:u-dana', actorName: 'Dana Ops' });
    await store.createManual(TENANT, { subjectType: 'service', subjectKey: 'cdn', title: 'a fact that ran out', summary: 'The certificate is renewed by hand until March.', tags: [], expiresAt: new Date(Date.now() - 60_000) }, 'u-dana', 'Dana Ops');
    await store.createManual(TENANT, { subjectType: 'service', subjectKey: 'cdn', title: 'a fact still in force', summary: 'The CDN is fronted by two providers.', tags: [], expiresAt: new Date(Date.now() + 86_400_000) }, 'u-dana', 'Dana Ops');

    const visible = (await store.listVisible(TENANT)).map((e) => e.title).sort();
    expect(visible).toEqual(['a fact still in force', 'retired lesson']);
    const { files } = await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    expect(files.filter((f) => f.kind === 'lesson').map((f) => f.title).sort()).toEqual(visible);
    for (const f of files) expect(f.content).not.toContain('a fact that ran out');
  });

  it('tolerates a stored review with missing lists', async () => {
    const { service, world } = setup();
    const a = incident(8, 'Sparse');
    world.reviews = [{ ...review(a, 1), review: {} as never }];
    const { files } = await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    expect(file(files, 'incidents/Acme 8 Sparse.md').content).toContain('This incident taught no lesson.');
  });

  it('with ids omitted, no file carries an internal id', async () => {
    const { service, store, a } = await populated();
    // A finding that quotes a request id, and a lesson resting on an incident that no longer resolves.
    const gone = randomUUID();
    await store.applyWrite(TENANT, lesson(randomUUID(), gone, 2, { title: 'orphan lesson', subjectKey: 'cdn', learned: { lens: 'stability', reasoning: 'r', evidence: [evidence(gone, 2, `request ${randomUUID()} failed`)] } }), ACTOR);
    await store.applyWrite(TENANT, { kind: 'corroborate', entryId: (await store.listAll(TENANT)).find((e) => e.title === 'orphan lesson')!.id, evidence: [evidence(a, 11, `trace ${randomUUID()}`)], sourceIncidentId: a, sourceClaimRef: { incidentId: a, seq: 11 } }, ACTOR);

    const omitted = await service.vault('acme', TENANT, { ids: 'omit', fresh: true });
    for (const f of omitted.files) {
      expect(hasUuid(f.path)).toBe(false);
      expect(hasUuid(f.content)).toBe(false);
      expect(hasUuid(f.title)).toBe(false);
      expect(hasUuid(f.summary)).toBe(false);
    }
    const included = await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    expect(included.files.some((f) => hasUuid(f.content))).toBe(true);
  });

  it('reads the tenant-wide stores once each, and history a bounded number at a time', async () => {
    const { store, service, architectureStore, architecture, reviews, improvements } = setup();
    const a = incident(1, 'Many');
    for (let i = 0; i < 30; i += 1) await store.applyWrite(TENANT, lesson(randomUUID(), a, i + 1, { title: `lesson ${i}`, subjectKey: `svc-${i}` }), ACTOR);
    const links = jest.spyOn(store, 'listLinks');
    const perEntryCitations = jest.spyOn(store, 'listCitations');
    const byId = jest.spyOn(store, 'getById');
    let inFlight = 0;
    let peak = 0;
    const realEvents = store.listEvents.bind(store);
    const events = jest.spyOn(store, 'listEvents').mockImplementation(async (tenantId, entryId) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      const out = await realEvents(tenantId, entryId);
      inFlight -= 1;
      return out;
    });

    const { files } = await service.vault('acme', TENANT, { ids: 'include', fresh: true });

    expect(files.filter((f) => f.kind === 'lesson')).toHaveLength(30);
    expect(events).toHaveBeenCalledTimes(30);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
    // Links and citations are read for the tenant, never per entry.
    expect(perEntryCitations).not.toHaveBeenCalled();
    expect(byId).not.toHaveBeenCalled();
    for (const call of links.mock.calls) expect(call[1] === undefined || (call[1] as string[]).length === 30).toBe(true);
    expect(architectureStore.listEvidence).toHaveBeenCalledTimes(1);
    expect(architectureStore.listEvidence).toHaveBeenCalledWith(TENANT);
    expect(architecture.getPicture).toHaveBeenCalledWith('acme');
    expect(reviews.listComplete).toHaveBeenCalledTimes(1);
    expect(improvements.list).toHaveBeenCalledWith(TENANT, 'all');
  });
});

describe('MemoryEntryPresenter.details: the batched "why" is the per-entry "why"', () => {
  it('returns for every entry exactly what detail() returns for it', async () => {
    const { store, presenter } = setup();
    const [a, b, c] = [incident(1, 'a'), incident(2, 'b'), incident(3, 'c')];
    const [held, disputing, seedling] = [randomUUID(), randomUUID(), randomUUID()];
    await store.applyWrite(TENANT, lesson(held, a, 1), ACTOR);
    await store.applyWrite(TENANT, { kind: 'corroborate', entryId: held, evidence: [evidence(b, 3, 'seen again')], sourceIncidentId: b, sourceClaimRef: { incidentId: b, seq: 3 } }, ACTOR);
    await store.applyWrite(TENANT, lesson(disputing, c, 9, { title: 'the pool is not the limit', summary: 'The database is the limit.' }), ACTOR);
    await store.link(TENANT, { fromEntryId: disputing, toEntryId: held, relation: 'contradicts', reason: 'the database saturated first', incidentId: c }, ACTOR);
    await store.applyWrite(TENANT, lesson(seedling, a, 5, { title: 'an early idea', subjectKey: 'orders-db' }), ACTOR);
    await store.applyWrite(TENANT, { kind: 'supersede', entryId: seedling, supersededBy: disputing, reason: 'replaced', sourceIncidentId: c, sourceClaimRef: { incidentId: c, seq: 9 } }, ACTOR);
    await store.recordCitation(TENANT, held, c, 'room-open');
    await store.recordCitationOutcome(TENANT, held, c, 'helped');

    const entries = await store.listAll(TENANT);
    const batched = await presenter.details(TENANT, entries);
    expect(batched).toHaveLength(3);
    for (const detail of batched) {
      const single = await presenter.detail(TENANT, detail.entry.id);
      expect(detail).toEqual(single);
    }
    expect(batched.find((d) => d.entry.id === held)).toMatchObject({ entry: { contested: true, maturity: 'growing', uses: { total: 1, helped: 1 } } });
  });

  it('answers nothing for nothing, and leaves a deleted entry out', async () => {
    const { store, presenter } = setup();
    expect(await presenter.details(TENANT, [])).toEqual([]);
    const a = incident(1, 'a');
    const id = randomUUID();
    await store.applyWrite(TENANT, lesson(id, a, 1), ACTOR);
    await store.delete(TENANT, id, 'u-dana');
    expect(await presenter.details(TENANT, await store.listAll(TENANT))).toEqual([]);
  });
});

describe('MemoryVaultService: the per-process cache', () => {
  afterEach(() => jest.restoreAllMocks());

  it('reads the brain once for thirty seconds per tenant, renders each id mode once from that read, then reads again', async () => {
    const { service, reviews, store } = await populated();
    const events = jest.spyOn(store, 'listEvents');
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const first = await service.vault('acme', TENANT, { ids: 'include' });
    const second = await service.vault('acme', TENANT, { ids: 'include' });
    expect(second).toBe(first);
    expect(reviews.listComplete).toHaveBeenCalledTimes(1);

    // The other id mode is its own rendering of the SAME read: nothing is read again.
    const omitted = await service.vault('acme', TENANT, { ids: 'omit' });
    expect(omitted).not.toBe(first);
    expect(omitted.generatedAt).toBe(first.generatedAt);
    expect(await service.vault('acme', TENANT, { ids: 'omit' })).toBe(omitted);
    expect(reviews.listComplete).toHaveBeenCalledTimes(1);
    expect(events).toHaveBeenCalledTimes(1);
    expect(service.cacheSize).toBe(1);
    expect(omitted.files.some((f) => f.content.includes('landfall_id: '))).toBe(false);
    expect(first.files.some((f) => f.content.includes('landfall_id: '))).toBe(true);

    now += VAULT_CACHE_TTL_MS - 1;
    expect(await service.vault('acme', TENANT, { ids: 'include' })).toBe(first);
    now += 2;
    const later = await service.vault('acme', TENANT, { ids: 'include' });
    expect(later).not.toBe(first);
    expect(reviews.listComplete).toHaveBeenCalledTimes(2);
  });

  it('reads once when both id modes are asked for at the same moment', async () => {
    const { service, reviews } = await populated();
    const [withIds, without] = await Promise.all([service.vault('acme', TENANT, { ids: 'include' }), service.vault('acme', TENANT, { ids: 'omit' })]);
    expect(withIds).not.toBe(without);
    expect(reviews.listComplete).toHaveBeenCalledTimes(1);
  });

  it('can be bypassed, and a bypassing read does not fill it', async () => {
    const { service, reviews } = await populated();
    await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    await service.vault('acme', TENANT, { ids: 'include', fresh: true });
    expect(reviews.listComplete).toHaveBeenCalledTimes(2);
    expect(service.cacheSize).toBe(0);
  });

  it('builds once for concurrent requests', async () => {
    const { service, reviews } = await populated();
    const [a, b] = await Promise.all([service.vault('acme', TENANT, { ids: 'include' }), service.vault('acme', TENANT, { ids: 'include' })]);
    expect(a).toBe(b);
    expect(reviews.listComplete).toHaveBeenCalledTimes(1);
  });

  it('is bounded: it never holds more than the maximum, however many tenants ask', async () => {
    const { service } = setup();
    for (let i = 0; i < VAULT_CACHE_MAX + 25; i += 1) await service.vault('acme', `tenant-${i}`, { ids: 'omit' });
    expect(service.cacheSize).toBe(VAULT_CACHE_MAX);
    service.clearCache();
    expect(service.cacheSize).toBe(0);
  });

  it('is bounded by bytes too: the oldest tenants go when the total passes the limit, and the newest always stays', async () => {
    const { service } = setup();
    expect(service.maxCacheBytes).toBe(VAULT_CACHE_MAX_BYTES);
    await service.vault('acme', 'tenant-0', { ids: 'omit' });
    const one = service.cacheBytes;
    // An empty brain still renders its schema, its skills and its views.
    expect(one).toBeGreaterThan(20_000);

    service.maxCacheBytes = Math.floor(one * 2.5);
    await service.vault('acme', 'tenant-1', { ids: 'omit' });
    expect(service.cacheSize).toBe(2);
    await service.vault('acme', 'tenant-2', { ids: 'omit' });
    expect(service.cacheSize).toBe(2);
    expect(service.cacheBytes).toBeLessThanOrEqual(service.maxCacheBytes);
    // tenant-0 went: asking again reads its brain again.
    const assemble = jest.spyOn(service, 'assemble');
    await service.vault('acme', 'tenant-2', { ids: 'omit' });
    expect(assemble).not.toHaveBeenCalled();
    await service.vault('acme', 'tenant-0', { ids: 'omit' });
    expect(assemble).toHaveBeenCalledTimes(1);

    // One vault larger than the whole limit is still kept, alone, so it is not rebuilt on every click.
    service.maxCacheBytes = 1;
    const big = await service.vault('acme', 'tenant-9', { ids: 'omit' });
    expect(service.cacheSize).toBe(1);
    expect(await service.vault('acme', 'tenant-9', { ids: 'omit' })).toBe(big);
  });

  it('counts the second rendering and the archive toward the bytes it holds', async () => {
    const { service } = await populated();
    await service.vault('acme', TENANT, { ids: 'include' });
    const afterOne = service.cacheBytes;
    await service.vault('acme', TENANT, { ids: 'omit' });
    const afterTwo = service.cacheBytes;
    expect(afterTwo).toBeGreaterThan(afterOne);
    const archive = await service.archive('acme', TENANT, 'u-dana');
    expect(service.cacheBytes).toBe(afterTwo + archive.bytes.length);
    await service.archive('acme', TENANT, 'u-dana');
    expect(service.cacheBytes).toBe(afterTwo + archive.bytes.length);
  });

  it('does not keep a failed build', async () => {
    const { service, reviews } = setup();
    reviews.listComplete.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(service.vault('acme', TENANT, { ids: 'include' })).rejects.toThrow('database unavailable');
    await new Promise((resolve) => setImmediate(resolve));
    expect(service.cacheSize).toBe(0);
    await expect(service.vault('acme', TENANT, { ids: 'include' })).resolves.toBeDefined();
  });
});

describe('MemoryVaultService.tree and page (contracts/vault.md section 3)', () => {
  it('tree lists every file with its folder, and the links between Markdown pages', async () => {
    const { service, lessonId, a } = await populated();
    const tree = await service.tree('acme', TENANT);
    expect(tree.org).toEqual({ slug: 'acme', name: 'Acme' });
    expect(typeof tree.generatedAt).toBe('string');
    const paths = tree.pages.map((p) => p.path);
    expect(paths).toEqual(expect.arrayContaining(['Start here.md', 'AGENTS.md', 'index.md', LESSON_PATH, INCIDENT_PATH, 'views/Lessons.base', 'maps/Architecture.canvas', '.obsidian/types.json', 'skills/brain-query/SKILL.md']));
    const lessonRow = tree.pages.find((p) => p.path === LESSON_PATH)!;
    expect(lessonRow).toEqual({ path: LESSON_PATH, title: 'checkout-api exhausts its pool', kind: 'lesson', folder: 'lessons', summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.', maturity: 'seedling', lens: 'stability', status: 'active', entryId: lessonId });
    expect(tree.pages.find((p) => p.path === INCIDENT_PATH)).toMatchObject({ kind: 'incident', incidentId: a });
    // Only a lesson row carries an entry id, and only an incident row an incident id.
    for (const row of tree.pages) {
      expect('entryId' in row).toBe(row.kind === 'lesson');
      expect('incidentId' in row).toBe(row.kind === 'incident');
    }
    expect(tree.pages.find((p) => p.path === 'Start here.md')).toMatchObject({ folder: '', kind: 'start' });
    expect(tree.pages.find((p) => p.path === 'skills/brain-query/SKILL.md')).toMatchObject({ folder: 'skills/brain-query', kind: 'skill' });
    expect(tree.pages.find((p) => p.path === 'improvements/Raise the pool floor.md')).toMatchObject({ status: 'open' });
    expect(tree.pages.find((p) => p.path === 'maps/Architecture.canvas')).not.toHaveProperty('status');
    expect(tree.links).toEqual(expect.arrayContaining([{ from: LESSON_PATH, to: INCIDENT_PATH }]));
    for (const link of tree.links) expect(paths).toContain(link.to);
  });

  it('tree tells two lessons with the same title apart by their entry ids', async () => {
    const { service, store, lessonId, a } = await populated();
    // The first lesson is retired, and a later incident teaches one with the very same title.
    await store.downgrade(TENANT, lessonId, { reason: 'the pool was resized', actor: 'user:u-dana', actorName: 'Dana Ops' });
    const again = randomUUID();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store.applyWrite(TENANT, lesson(again, a, 8), ACTOR);

    const tree = await service.tree('acme', TENANT);
    const rows = tree.pages.filter((p) => p.kind === 'lesson');
    expect(rows.map((r) => r.title)).toEqual(['checkout-api exhausts its pool', 'checkout-api exhausts its pool']);
    const byEntry = new Map(rows.map((r) => [r.entryId, r]));
    expect(byEntry.get(lessonId)).toMatchObject({ path: LESSON_PATH, status: 'retired' });
    expect(byEntry.get(again)).toMatchObject({ path: 'lessons/checkout-api exhausts its pool (2).md', status: 'active' });
  });

  it('tree is worked out once per render, and leaves redirect pages out', async () => {
    const { service, store, lessonId } = await populated();
    const b = incident(19, 'Checkout 5xx again');
    await store.applyWrite(
      TENANT,
      { kind: 'revise', entryId: lessonId, subjectType: 'service', subjectKey: 'checkout-api', title: 'checkout-api runs out of connections under load', summary: 'The pool is the limit.', confidence: 'established', sourceIncidentId: b, sourceClaimRef: { incidentId: b, seq: 4 }, learned: { lens: 'stability', reasoning: 'Seen twice.', evidence: [evidence(b, 4, 'pool exhausted again')] } },
      ACTOR,
    );
    const first = await service.tree('acme', TENANT);
    expect(await service.tree('acme', TENANT)).toBe(first);
    // The download holds the redirect page; the tree does not list it, and nothing in the tree points at it.
    const { files } = await service.vault('acme', TENANT, { ids: 'include' });
    expect(file(files, LESSON_PATH).kind).toBe('redirect');
    expect(first.pages.some((p) => p.path === LESSON_PATH)).toBe(false);
    expect(first.pages.filter((p) => p.kind === 'lesson')).toHaveLength(1);
    expect(first.links.some((l) => l.from === LESSON_PATH || l.to === LESSON_PATH)).toBe(false);
    // Its address still answers, with the lesson.
    expect(await service.page('acme', TENANT, LESSON_PATH)).toMatchObject({ path: 'lessons/checkout-api runs out of connections under load.md', redirectedFrom: LESSON_PATH, entryId: lessonId });
  });

  it('page answers a lesson with properties, body, raw text, its entry id, outgoing links and backlinks', async () => {
    const { service, lessonId } = await populated();
    const page = (await service.page('acme', TENANT, LESSON_PATH)) as VaultPageResponse;
    expect(page.path).toBe(LESSON_PATH);
    expect(page.kind).toBe('lesson');
    expect(page.title).toBe('checkout-api exhausts its pool');
    expect(page.entryId).toBe(lessonId);
    expect(page.incidentId).toBeUndefined();
    expect(page.redirectedFrom).toBeUndefined();
    expect(page.properties).toMatchObject({ type: 'lesson', lens: 'stability', maturity: 'seedling', contested: false, incident_count: 1, incidents: ['[[incidents/Acme 12 Checkout 5xx|Acme 12]]'] });
    expect(page.raw.startsWith('---\n')).toBe(true);
    expect(page.markdown.startsWith('# checkout-api exhausts its pool')).toBe(true);
    expect(page.markdown).not.toContain('landfall_url');
    expect(page.outgoing).toEqual(expect.arrayContaining([{ path: INCIDENT_PATH, title: 'Acme 12: Checkout 5xx' }, { path: 'resources/checkout-api.md', title: 'Checkout API' }]));
    const back = page.backlinks.find((b) => b.path === INCIDENT_PATH)!;
    expect(back.title).toBe('Acme 12: Checkout 5xx');
    expect(back.context).toContain('[[lessons/checkout-api exhausts its pool|');
  });

  it('page answers an incident with its incident id, and a non-Markdown file with its text in raw', async () => {
    const { service, a } = await populated();
    const incidentPage = (await service.page('acme', TENANT, INCIDENT_PATH)) as VaultPageResponse;
    expect(incidentPage.incidentId).toBe(a);
    expect(incidentPage.entryId).toBeUndefined();
    const canvas = (await service.page('acme', TENANT, 'maps/Architecture.canvas')) as VaultPageResponse;
    expect(canvas).toMatchObject({ kind: 'canvas', markdown: '', properties: {}, outgoing: [] });
    expect(JSON.parse(canvas.raw)).toHaveProperty('nodes');
  });

  it('page resolves an earlier title of a lesson and says where it was redirected from', async () => {
    const { service, store, lessonId, a } = await populated();
    const b = incident(19, 'Checkout 5xx again');
    await store.applyWrite(
      TENANT,
      {
        kind: 'revise',
        entryId: lessonId,
        subjectType: 'service',
        subjectKey: 'checkout-api',
        title: 'checkout-api runs out of connections under load',
        summary: 'The pool is the limit above 400 concurrent requests.',
        confidence: 'established',
        sourceIncidentId: b,
        sourceClaimRef: { incidentId: b, seq: 4 },
        learned: { lens: 'stability', reasoning: 'Seen twice.', evidence: [evidence(b, 4, 'pool exhausted again')] },
      },
      ACTOR,
    );
    void a;
    const renamed = 'lessons/checkout-api runs out of connections under load.md';
    const byOldPath = (await service.page('acme', TENANT, LESSON_PATH)) as VaultPageResponse;
    expect(byOldPath.path).toBe(renamed);
    expect(byOldPath.redirectedFrom).toBe(LESSON_PATH);
    expect(byOldPath.entryId).toBe(lessonId);
    expect(byOldPath.properties['aliases']).toEqual(['checkout-api exhausts its pool']);
    const byOldTitle = (await service.page('acme', TENANT, 'checkout-api exhausts its pool')) as VaultPageResponse;
    expect(byOldTitle.path).toBe(renamed);
    expect(byOldTitle.redirectedFrom).toBe('checkout-api exhausts its pool');
    const direct = (await service.page('acme', TENANT, renamed)) as VaultPageResponse;
    expect(direct.redirectedFrom).toBeUndefined();
  });

  it('page answers a miss with up to five nearest pages', async () => {
    const { service } = await populated();
    const miss = await service.page('acme', TENANT, 'lessons/checkout-api exhausts the pool.md');
    expect(miss).toEqual({ found: false, nearest: expect.arrayContaining([{ path: LESSON_PATH, title: 'checkout-api exhausts its pool' }]) });
    expect((miss as { nearest: unknown[] }).nearest.length).toBeLessThanOrEqual(5);
    expect(await service.page('acme', TENANT, 'zzzz/qqqq.md')).toEqual({ found: false, nearest: [] });
  });
});

describe('MemoryVaultService.archive (contracts/vault.md section 3)', () => {
  it('zips every file under one top folder, named by slug and date, and records the export once', async () => {
    const { service, audit } = await populated();
    const snapshot = await service.vault('acme', TENANT, { ids: 'include' });
    const archive = await service.archive('acme', TENANT, 'u-dana');

    expect(archive.filename).toBe(`acme-incident-memory-${snapshot.generatedAt.slice(0, 10)}.zip`);
    expect(archive.fileCount).toBe(snapshot.files.length);
    const unzipped = unzipSync(archive.bytes);
    const names = Object.keys(unzipped).filter((n) => !n.endsWith('/'));
    expect(names).toHaveLength(snapshot.files.length);
    for (const name of names) expect(name.startsWith('acme-incident-memory/')).toBe(true);
    for (const f of snapshot.files) expect(strFromU8(unzipped[`acme-incident-memory/${f.path}`])).toBe(f.content);
    // The download carries ids: it is the member's own organization.
    expect(strFromU8(unzipped[`acme-incident-memory/${LESSON_PATH}`])).toContain('landfall_id: ');

    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith({
      tenantId: TENANT,
      actorType: 'human',
      actorId: 'u-dana',
      action: 'memory.vault.exported',
      targetType: 'organization',
      targetId: TENANT,
      outcome: 'allowed',
      metadata: { fileCount: snapshot.files.length, bytes: archive.bytes.length, generatedAt: snapshot.generatedAt },
    });
  });

  it('gives the same bytes for two downloads of one render, compressed once, each download recorded', async () => {
    const { service, audit } = await populated();
    const a = await service.archive('acme', TENANT, 'u-dana');
    const b = await service.archive('acme', TENANT, 'u-noa');
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    // The very same buffer: the second download did not compress again.
    expect(b.bytes).toBe(a.bytes);
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record.mock.calls.map((c) => (c as unknown as [{ actorId: string }])[0].actorId)).toEqual(['u-dana', 'u-noa']);
  });

  it('does not record an export that could not be built', async () => {
    const { service, audit, reviews } = setup();
    reviews.listComplete.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(service.archive('acme', TENANT, 'u-dana')).rejects.toThrow('database unavailable');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('zips an empty brain into a valid vault', async () => {
    const { service } = setup();
    const archive = await service.archive('acme', TENANT, 'u-dana');
    const names = Object.keys(unzipSync(archive.bytes));
    expect(names).toEqual(expect.arrayContaining(['acme-incident-memory/Start here.md', 'acme-incident-memory/AGENTS.md', 'acme-incident-memory/.obsidian/types.json']));
  });
});
