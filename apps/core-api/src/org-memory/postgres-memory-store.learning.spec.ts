// postgres-memory-store.learning.spec.ts: specs/20261002-second-brain-learning-cycle.
// The Postgres store's learning writes (a lesson, corroborate, supersede, link,
// withdrawEvidence, citation outcomes) over a small in-memory fake of exactly
// the Prisma operations the store issues. The same behaviours are asserted
// against a real database by the shared conformance battery
// (`postgres-memory-conformance.integration-spec.ts`); this file is what the
// unit run, which gates every pull request, can see without Docker.
//
// Same approach as `org-memory-embedding-write.spec.ts`: the store talks to
// Prisma only through `withTenant`, which calls `prisma.$transaction(fn)`, so
// the fake is a `tx` with four tables and a `$executeRaw` that swallows
// `set_config` and the embedding UPDATE.
import { randomUUID } from 'node:crypto';
import { Prisma } from '@landfall/persistence';
import type { EmbeddingProvider, MemoryEvidenceItem, MemoryWrite } from '@landfall/org-memory';
import { PostgresMemoryStore } from './postgres-memory-store';
import { PostgresMemoryRetriever } from './postgres-memory-retriever';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ACTOR = 'system:learning';
const AT = '2026-10-01T09:00:00.000Z';

type Row = Record<string, unknown>;

/** `where` as the store writes it: equality, `{ in }`, `{ not }`, `{ gt }`, `OR`. */
function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return (want as Row[]).some((w) => matches(row, w));
    const have = row[key];
    if (want !== null && typeof want === 'object' && !(want instanceof Date)) {
      const w = want as Row;
      if ('in' in w) return (w['in'] as unknown[]).includes(have);
      if ('not' in w) return have !== w['not'];
      if ('gt' in w) return have !== null && have !== undefined && (have as Date) > (w['gt'] as Date);
      return false;
    }
    return want === null ? have === null || have === undefined : have === want;
  });
}

function ordered(rows: Row[], orderBy: Row | undefined): Row[] {
  if (!orderBy) return rows;
  const [key, dir] = Object.entries(orderBy)[0];
  return [...rows].sort((a, b) => {
    const [x, y] = [a[key] as number | Date, b[key] as number | Date];
    return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'desc' ? -1 : 1);
  });
}

const p2002 = (): Error => new Prisma.PrismaClientKnownRequestError('unique constraint', { code: 'P2002', clientVersion: 'test' });

function makeFakePrisma() {
  const events: Row[] = [];
  const entries: Row[] = [];
  const links: Row[] = [];
  const citations: Row[] = [];
  let clock = Date.parse('2026-10-02T00:00:00.000Z');
  const now = (): Date => new Date((clock += 1000));

  const tx = {
    orgMemoryEvent: {
      findFirst: async ({ where, orderBy }: { where: Row; orderBy?: Row }) => ordered(events.filter((r) => matches(r, where)), orderBy)[0] ?? null,
      findMany: async ({ where, orderBy }: { where: Row; orderBy?: Row }) => ordered(events.filter((r) => matches(r, where)), orderBy),
      create: async ({ data }: { data: Row }) => {
        if (events.some((e) => e['entryId'] === data['entryId'] && e['seq'] === data['seq'])) throw p2002();
        const row = { ...data, createdAt: now() };
        events.push(row);
        return row;
      },
    },
    orgMemoryEntry: {
      findFirst: async ({ where }: { where: Row }) => entries.find((r) => matches(r, where)) ?? null,
      findMany: async ({ where, orderBy }: { where: Row; orderBy?: Row }) => ordered(entries.filter((r) => matches(r, where)), orderBy),
      create: async ({ data }: { data: Row }) => {
        // The column defaults of migration 0070, as Postgres would fill them.
        const row = { kind: 'fact', lens: null, reasoning: null, evidence: [], humanCorrected: false, supersededBy: null, createdByName: null, expiresAt: null, ...data, createdAt: now(), updatedAt: now() };
        entries.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const row = entries.find((r) => matches(r, where))!;
        Object.assign(row, data, { updatedAt: now() });
        return row;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = entries.filter((r) => matches(r, where));
        for (const row of hit) Object.assign(row, data, { updatedAt: now() });
        return { count: hit.length };
      },
    },
    orgMemoryLink: {
      create: async ({ data }: { data: Row }) => {
        if (links.some((l) => l['tenantId'] === data['tenantId'] && l['fromEntryId'] === data['fromEntryId'] && l['toEntryId'] === data['toEntryId'] && l['relation'] === data['relation'])) throw p2002();
        const row = { ...data, createdAt: now() };
        links.push(row);
        return row;
      },
      findMany: async ({ where, orderBy }: { where: Row; orderBy?: Row }) => ordered(links.filter((r) => matches(r, where)), orderBy),
    },
    orgMemoryCitation: {
      upsert: async ({ where, create }: { where: { tenantId_entryId_citingIncidentId: Row }; create: Row }) => {
        const existing = citations.find((c) => matches(c, where.tenantId_entryId_citingIncidentId));
        if (existing) return existing;
        const row = { outcome: null, outcomeAt: null, offeredVia: 'query', ...create, citedAt: now() };
        citations.push(row);
        return row;
      },
      findMany: async ({ where, orderBy }: { where: Row; orderBy?: Row }) => ordered(citations.filter((r) => matches(r, where)), orderBy),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = citations.filter((r) => matches(r, where));
        for (const row of hit) Object.assign(row, data);
        return { count: hit.length };
      },
    },
    $executeRaw: async () => undefined,
  };
  const prisma = { $transaction: async (fn: (t: unknown) => unknown) => fn(tx), $executeRaw: tx.$executeRaw };
  return { prisma: prisma as never, events, entries, links, citations };
}

function makeStore() {
  const fake = makeFakePrisma();
  const provider: EmbeddingProvider = { dimensions: 1024, embed: jest.fn(async () => null) };
  const store = new PostgresMemoryStore(fake.prisma, new PostgresMemoryRetriever(fake.prisma, provider));
  return { ...fake, store, embed: provider.embed as jest.Mock };
}

const ref = (seq: number, incidentId = randomUUID()) => ({ incidentId, seq });
const evidenceOf = (r: { incidentId: string; seq: number }, quote: string): MemoryEvidenceItem => ({ incidentId: r.incidentId, seq: r.seq, quote, at: AT });

function lesson(id: string, r: { incidentId: string; seq: number }, over: Partial<Extract<MemoryWrite, { kind: 'create' }>> = {}): MemoryWrite {
  return {
    kind: 'create',
    entryId: id,
    subjectType: 'service',
    subjectKey: 'checkout-api',
    tags: ['pool'],
    title: 'checkout-api exhausts its pool',
    summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
    confidence: 'unconfirmed',
    sourceIncidentId: r.incidentId,
    sourceClaimRef: r,
    learned: { lens: 'stability', reasoning: 'the finding ties the 5xx to the pool', evidence: [evidenceOf(r, 'pool exhausted under load')] },
    ...over,
  };
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

describe('PostgresMemoryStore: learned writes (specs/20261002-second-brain-learning-cycle)', () => {
  it('create with learned content: a lesson row under the caller\'s id, the evidence on the row and on the event', async () => {
    const { store, events } = makeStore();
    const r = ref(7);
    const id = randomUUID();
    await store.applyWrite(TENANT, lesson(id, r), ACTOR);

    expect(await store.getById(TENANT, id)).toMatchObject({ id, kind: 'lesson', lens: 'stability', reasoning: 'the finding ties the 5xx to the pool', confidence: 'unconfirmed', status: 'active', humanCorrected: false, supersededBy: null, evidence: [evidenceOf(r, 'pool exhausted under load')] });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ entryId: id, seq: 1, eventType: 'memory.entry.created', actor: ACTOR, sourceIncidentId: r.incidentId, sourceClaimRef: r });
    expect(events[0]['payload']).toMatchObject({ kind: 'lesson', lens: 'stability', evidence: [evidenceOf(r, 'pool exhausted under load')] });
  });

  it('a legacy create (no learned content) is exactly what it was: a fact, a generated id, the original payload keys', async () => {
    const { store, events, entries } = makeStore();
    const r = ref(2);
    await store.applyWrite(TENANT, { kind: 'create', subjectType: 'service', subjectKey: 'legacy', tags: [], title: 't', summary: 's', confidence: 'established', sourceIncidentId: r.incidentId, sourceClaimRef: r }, 'system:extraction');
    expect(Object.keys(events[0]['payload'] as Row).sort()).toEqual(['confidence', 'subjectKey', 'subjectType', 'summary', 'tags', 'title']);
    expect(entries[0]).toMatchObject({ kind: 'fact', lens: null, evidence: [] });
  });

  it('corroborate: text untouched and not re-embedded, incident and evidence unioned, established on the second incident', async () => {
    const { store, events, embed } = makeStore();
    const first = ref(7);
    const id = randomUUID();
    await store.applyWrite(TENANT, lesson(id, first), ACTOR);
    await flush();
    const embedsAfterCreate = embed.mock.calls.length;
    const before = (await store.getById(TENANT, id))!;

    const second = ref(3);
    const write: MemoryWrite = { kind: 'corroborate', entryId: id, evidence: [evidenceOf(second, 'the same exhaustion')], sourceIncidentId: second.incidentId, sourceClaimRef: second };
    await store.applyWrite(TENANT, write, ACTOR);
    await flush();

    const after = (await store.getById(TENANT, id))!;
    expect([after.title, after.summary]).toEqual([before.title, before.summary]);
    expect(after.sourceIncidentIds).toEqual([first.incidentId, second.incidentId]);
    expect(after.evidence!.map((e) => e.seq)).toEqual([7, 3]);
    expect(after.confidence).toBe('established');
    expect(after.revision).toBe(2);
    expect(events[1]).toMatchObject({ eventType: 'memory.entry.corroborated', sourceIncidentId: second.incidentId, sourceClaimRef: second });
    expect(embed.mock.calls.length).toBe(embedsAfterCreate);

    // Corroborating a retired entry is a no-op: nothing is in force to support.
    await store.downgrade(TENANT, id);
    await store.applyWrite(TENANT, { ...write, sourceClaimRef: ref(9) }, ACTOR);
    expect(events.filter((e) => e['eventType'] === 'memory.entry.corroborated')).toHaveLength(1);
  });

  it('revise with learned content keeps the previous text on the event and keeps the lens the belief was learned through', async () => {
    const { store, events } = makeStore();
    const first = ref(7);
    const id = randomUUID();
    await store.applyWrite(TENANT, lesson(id, first), ACTOR);
    const second = ref(4);
    await store.applyWrite(
      TENANT,
      { kind: 'revise', entryId: id, subjectType: 'service', subjectKey: 'checkout-api', title: 'sharper', summary: 'sharper statement', confidence: 'unconfirmed', sourceIncidentId: second.incidentId, sourceClaimRef: second, learned: { lens: 'response', reasoning: 'narrowed', evidence: [evidenceOf(second, 'narrower')] } },
      ACTOR,
    );
    expect((events[1]['payload'] as Row)['previous']).toEqual({ title: 'checkout-api exhausts its pool', summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.' });
    expect(await store.getById(TENANT, id)).toMatchObject({ title: 'sharper', summary: 'sharper statement', lens: 'stability', reasoning: 'narrowed' });
    expect((await store.getById(TENANT, id))!.evidence).toHaveLength(2);
  });

  it('supersede: retired, names its replacement, and the contradicting claim never counts as its support', async () => {
    const { store } = makeStore();
    const oldRef = ref(7);
    const oldId = randomUUID();
    await store.applyWrite(TENANT, lesson(oldId, oldRef), ACTOR);
    const newRef = ref(9);
    const newId = randomUUID();
    await store.applyWrite(TENANT, lesson(newId, newRef, { subjectKey: 'orders-db' }), ACTOR);
    await store.applyWrite(TENANT, { kind: 'supersede', entryId: oldId, supersededBy: newId, reason: 'the database is the limit', sourceIncidentId: newRef.incidentId, sourceClaimRef: newRef }, ACTOR);

    expect(await store.getById(TENANT, oldId)).toMatchObject({ status: 'downgraded', supersededBy: newId });
    expect((await store.listActive(TENANT)).map((e) => e.id)).toEqual([newId]);
    const events = await store.listEvents(TENANT, oldId);
    expect(events[1]).toMatchObject({ eventType: 'memory.entry.superseded', payload: { supersededBy: newId, reason: 'the database is the limit' } });
    expect(await store.listActiveSourceClaimRefs(TENANT)).toEqual([{ entryId: newId, refs: [newRef] }]);
  });

  it('supersede never retires an entry a person corrected in the meantime', async () => {
    const { store, entries } = makeStore();
    const r = ref(7);
    const id = randomUUID();
    await store.applyWrite(TENANT, lesson(id, r), ACTOR);
    // The correction lands after the learning pass read the entry as untouched.
    entries[0]['humanCorrected'] = true;
    await store.applyWrite(TENANT, { kind: 'supersede', entryId: id, supersededBy: randomUUID(), reason: 'x', sourceIncidentId: r.incidentId, sourceClaimRef: ref(9) }, ACTOR);
    expect(await store.getById(TENANT, id)).toMatchObject({ status: 'active', supersededBy: null });
  });

  it('link: one row per (from, to, relation), one history row on each end, and only the linking lesson carries the claim', async () => {
    const { store, links, events } = makeStore();
    const aRef = ref(7);
    const a = randomUUID();
    await store.applyWrite(TENANT, lesson(a, aRef), ACTOR);
    const bRef = ref(9);
    const b = randomUUID();
    await store.applyWrite(TENANT, lesson(b, bRef, { subjectKey: 'orders-db' }), ACTOR);

    const input = { fromEntryId: b, toEntryId: a, relation: 'contradicts' as const, reason: 'the database saturated first', incidentId: bRef.incidentId, sourceClaimRef: bRef };
    await store.link(TENANT, input, ACTOR);
    await store.link(TENANT, input, ACTOR); // the unique index makes this a no-op

    expect(links).toHaveLength(1);
    expect(await store.listLinks(TENANT, [a])).toEqual([{ fromEntryId: b, toEntryId: a, relation: 'contradicts', reason: 'the database saturated first', incidentId: bRef.incidentId, createdAt: expect.any(Date) }]);
    expect(await store.listLinks(TENANT, [])).toEqual([]);
    expect(await store.listLinks(TENANT)).toHaveLength(1);

    const linked = events.filter((e) => e['eventType'] === 'memory.entry.linked');
    expect(linked).toHaveLength(2);
    expect(linked.find((e) => e['entryId'] === b)).toMatchObject({ sourceClaimRef: bRef, payload: { direction: 'out', otherEntryId: a, relation: 'contradicts' } });
    expect(linked.find((e) => e['entryId'] === a)).toMatchObject({ sourceClaimRef: null, sourceIncidentId: null, payload: { direction: 'in', otherEntryId: b } });
    // The contested belief still rests only on its own finding.
    expect((await store.listExistingForExtraction(TENANT)).find((e) => e.id === a)!.sourceClaimRefs).toEqual([aRef]);
  });

  it('withdrawEvidence: marks the finding, drops its incident from the supporting ones, leaves text and status alone, once', async () => {
    const { store, events } = makeStore();
    const first = ref(7);
    const id = randomUUID();
    await store.applyWrite(TENANT, lesson(id, first), ACTOR);
    const second = ref(3);
    await store.applyWrite(TENANT, { kind: 'corroborate', entryId: id, evidence: [evidenceOf(second, 'seen again')], sourceIncidentId: second.incidentId, sourceClaimRef: second }, ACTOR);

    await store.withdrawEvidence(TENANT, id, second, { reason: 'quarantined' });
    await store.withdrawEvidence(TENANT, id, second); // already withdrawn
    await store.withdrawEvidence(TENANT, id, ref(99)); // never rested on it
    await store.withdrawEvidence(TENANT, randomUUID(), second); // unknown entry

    const after = (await store.getById(TENANT, id))!;
    expect(after.status).toBe('active');
    expect(after.sourceIncidentIds).toEqual([first.incidentId]);
    expect(after.evidence).toEqual([evidenceOf(first, 'pool exhausted under load'), { ...evidenceOf(second, 'seen again'), admitted: false }]);
    const withdrawn = events.filter((e) => e['eventType'] === 'memory.entry.evidence_withdrawn');
    expect(withdrawn).toHaveLength(1);
    expect(withdrawn[0]).toMatchObject({ actor: 'system:downgrade-detector', sourceIncidentId: second.incidentId, sourceClaimRef: second, payload: { incidentId: second.incidentId, seq: 3, reason: 'quarantined' } });
  });

  it('withdrawEvidence on an entry from before the learning cycle materializes its evidence from its events', async () => {
    const { store } = makeStore();
    const first = ref(2);
    await store.applyWrite(TENANT, { kind: 'create', subjectType: 'service', subjectKey: 'legacy', tags: [], title: 't', summary: 'the first finding', confidence: 'established', sourceIncidentId: first.incidentId, sourceClaimRef: first }, 'system:extraction');
    const id = (await store.listAll(TENANT))[0].id;
    const second = ref(5);
    await store.applyWrite(TENANT, { kind: 'revise', entryId: id, subjectType: 'service', subjectKey: 'legacy', title: 't', summary: 'the second finding', confidence: 'established', sourceIncidentId: second.incidentId, sourceClaimRef: second }, 'system:extraction');

    await store.withdrawEvidence(TENANT, id, first);

    const after = (await store.getById(TENANT, id))!;
    expect(after.sourceIncidentIds).toEqual([second.incidentId]);
    expect(after.evidence).toEqual([
      expect.objectContaining({ incidentId: first.incidentId, seq: 2, quote: 'the first finding', admitted: false }),
      expect.objectContaining({ incidentId: second.incidentId, seq: 5, quote: 'the second finding' }),
    ]);
  });

  it('citations: the first offer stands, an outcome is recorded on the row, and findCitations spans entries', async () => {
    const { store } = makeStore();
    const one = randomUUID();
    const two = randomUUID();
    const citing = randomUUID();
    await store.recordCitation(TENANT, one, citing, 'room-open');
    await store.recordCitation(TENANT, one, citing); // Beacon asks later
    await store.recordCitation(TENANT, two, citing);
    await store.recordCitationOutcome(TENANT, one, citing, 'helped');
    await store.recordCitationOutcome(TENANT, randomUUID(), citing, 'wrong'); // never offered: nothing to update

    expect(await store.listCitations(TENANT, one)).toEqual([{ citingIncidentId: citing, citedAt: expect.any(Date), offeredVia: 'room-open', outcome: 'helped', outcomeAt: expect.any(Date) }]);
    const offered = await store.findCitations(TENANT, { citingIncidentId: citing });
    expect(offered.map((c) => [c.entryId, c.offeredVia, c.outcome]).sort()).toEqual([[one, 'room-open', 'helped'], [two, 'query', null]].sort());
    expect(await store.findCitations(TENANT)).toHaveLength(2);
    expect(await store.findCitations(TENANT, { citingIncidentId: randomUUID() })).toEqual([]);
  });

  it('correct marks the row human-corrected; listExistingForExtraction reads an older correction from its event', async () => {
    const { store, entries } = makeStore();
    const r = ref(7);
    const id = randomUUID();
    await store.applyWrite(TENANT, lesson(id, r), ACTOR);
    expect((await store.listExistingForExtraction(TENANT))[0]).toMatchObject({ kind: 'lesson', lens: 'stability', humanTouched: false, supersededBy: null, sourceClaimRefs: [r] });

    await store.correct(TENANT, id, '22222222-2222-4222-8222-222222222222', { summary: 'a person rewrote this' });
    expect(entries[0]['humanCorrected']).toBe(true);
    expect((await store.listExistingForExtraction(TENANT))[0].humanTouched).toBe(true);

    // A correction made before migration 0070 left the column false; the event still says so.
    entries[0]['humanCorrected'] = false;
    expect((await store.listExistingForExtraction(TENANT))[0].humanTouched).toBe(true);
  });

  it('downgrade keeps who retired it on the event when a name is given, and the original empty payload when not', async () => {
    const { store, events } = makeStore();
    const a = randomUUID();
    const b = randomUUID();
    await store.applyWrite(TENANT, lesson(a, ref(1)), ACTOR);
    await store.applyWrite(TENANT, lesson(b, ref(2), { subjectKey: 'orders-db' }), ACTOR);
    await store.downgrade(TENANT, a, { reason: 'reworked', actor: 'user:u-dana', actorName: 'Dana Ops' });
    await store.downgrade(TENANT, b);
    const downgraded = events.filter((e) => e['eventType'] === 'memory.entry.downgraded');
    expect(downgraded[0]).toMatchObject({ actor: 'user:u-dana', payload: { reason: 'reworked', actorName: 'Dana Ops' } });
    expect(downgraded[1]).toMatchObject({ actor: 'system:downgrade-detector', payload: {} });
  });
});
