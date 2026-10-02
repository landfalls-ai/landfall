// observe-from-incident.spec.ts: specs/20261002-second-brain-learning-cycle
// (FR-017, FR-018; US4 acceptance scenarios 1 to 3).
// `PostgresArchitectureMapStore.observeFromIncident` over a small in-memory
// fake of exactly the Prisma operations it issues (through the real
// `withTenant`, which calls `prisma.$transaction(fn)`).
//
// The claim under test is a NEGATIVE one, so it is asserted on the rows
// themselves: an observation may add a row, add evidence and move
// `lastObservedAt`, and nothing else. A resource a person corrected comes out
// of a pass byte for byte as it went in.
import { randomUUID } from 'node:crypto';
import type { IncidentObservationInput } from '@landfall/architecture-map';
import { PostgresArchitectureMapStore } from '../postgres-architecture-map-store';

const TENANT = '11111111-1111-4111-8111-111111111111';
const INCIDENT = '22222222-2222-4222-8222-222222222222';
const AT = '2026-10-01T09:00:00.000Z';
const LONG_AGO = new Date('2026-01-01T00:00:00.000Z');

type Row = Record<string, unknown>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, want]) => {
    const have = row[key];
    if (want !== null && typeof want === 'object') {
      const w = want as Row;
      if ('not' in w) return have !== w['not'];
      if ('in' in w) return (w['in'] as unknown[]).includes(have);
      if ('has' in w) return Array.isArray(have) && have.includes(w['has']);
      return false;
    }
    return have === want;
  });
}

function makeStore() {
  const sources: Row[] = [];
  const elements: Row[] = [];
  const relationships: Row[] = [];
  const events: Row[] = [];
  const evidence: Row[] = [];
  const now = (): Date => new Date();

  const tx = {
    architectureSource: {
      upsert: async ({ where, create, update }: { where: { tenantId_incidentId: Row }; create: Row; update: Row }) => {
        const existing = sources.find((s) => matches(s, where.tenantId_incidentId));
        if (existing) return Object.assign(existing, update);
        const row = { id: randomUUID(), ...create, createdAt: now(), updatedAt: now() };
        sources.push(row);
        return row;
      },
      findMany: async ({ where }: { where: Row }) => sources.filter((r) => matches(r, where)),
    },
    architectureElement: {
      findMany: async ({ where }: { where: Row }) => elements.filter((r) => matches(r, where)),
      create: async ({ data }: { data: Row }) => {
        const row = { humanCorrected: false, createdByUserId: null, createdByName: null, ...data, createdAt: now(), updatedAt: now() };
        elements.push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = elements.filter((r) => matches(r, where));
        for (const row of hit) Object.assign(row, data);
        return { count: hit.length };
      },
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(elements.find((r) => matches(r, where))!, data),
    },
    architectureRelationship: {
      findFirst: async ({ where }: { where: Row }) => relationships.find((r) => matches(r, where)) ?? null,
      create: async ({ data }: { data: Row }) => {
        const row = { humanCorrected: false, createdByUserId: null, createdByName: null, ...data, createdAt: now(), updatedAt: now() };
        relationships.push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = relationships.filter((r) => matches(r, where));
        for (const row of hit) Object.assign(row, data);
        return { count: hit.length };
      },
      findMany: async ({ where }: { where: Row }) => relationships.filter((r) => matches(r, where)),
      update: async ({ where, data }: { where: Row; data: Row }) => Object.assign(relationships.find((r) => matches(r, where))!, data),
    },
    architectureEvent: {
      // The latest event unless the caller asks for the first (`orderBy: { seq: 'asc' }`).
      findFirst: async ({ where, orderBy }: { where: Row; orderBy?: { seq?: 'asc' | 'desc' } }) =>
        events.filter((r) => matches(r, where)).sort((a, b) => ((b['seq'] as number) - (a['seq'] as number)) * (orderBy?.seq === 'asc' ? -1 : 1))[0] ?? null,
      create: async ({ data }: { data: Row }) => {
        events.push({ id: randomUUID(), ...data, createdAt: now() });
        return data;
      },
    },
    architectureEvidence: {
      // `skipDuplicates` over the unique (tenant, target, incident, seq) index.
      createMany: async ({ data }: { data: Row[] }) => {
        let count = 0;
        for (const d of data) {
          const dup = evidence.some((e) => e['targetType'] === d['targetType'] && e['targetId'] === d['targetId'] && e['incidentId'] === d['incidentId'] && e['seq'] === d['seq']);
          if (dup) continue;
          evidence.push({ id: randomUUID(), ...d, createdAt: now() });
          count += 1;
        }
        return { count };
      },
      findMany: async ({ where }: { where: Row }) => evidence.filter((r) => matches(r, where)),
      // `groupBy({ by: [targetType, targetId, incidentId], _count: { _all: true } })`.
      groupBy: async ({ by, where }: { by: string[]; where: Row }) => {
        const groups = new Map<string, Row>();
        for (const e of evidence.filter((r) => matches(r, where))) {
          const key = by.map((k) => String(e[k])).join('|');
          const g = groups.get(key) ?? { ...Object.fromEntries(by.map((k) => [k, e[k]])), _count: { _all: 0 } };
          (g['_count'] as { _all: number })._all += 1;
          groups.set(key, g);
        }
        return [...groups.values()];
      },
    },
    $executeRaw: async () => undefined,
  };
  const prisma = { $transaction: async (fn: (t: unknown) => unknown) => fn(tx), $executeRaw: tx.$executeRaw };
  const store = new PostgresArchitectureMapStore(prisma as never);

  /** A row the map already holds, as an upload or the inventory left it. */
  const seedElement = (over: Row): Row => {
    const row = {
      id: randomUUID(), tenantId: TENANT, elementType: 'service', externalKind: null, elementKey: 'checkout-api', title: 'checkout-api',
      summary: 'Handles checkout.', confidence: 'established', status: 'active', revision: 3, sourceIds: ['doc-source'],
      lastObservedAt: LONG_AGO, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: LONG_AGO, updatedAt: LONG_AGO, ...over,
    };
    elements.push(row);
    return row;
  };
  const seedRelationship = (from: Row, to: Row, over: Row = {}): Row => {
    const row = {
      id: randomUUID(), tenantId: TENANT, fromElementId: from['id'], toElementId: to['id'], relationshipType: 'depends_on',
      relationshipKey: `${from['id']}::depends_on::${to['id']}`, confidence: 'established', status: 'active', revision: 2, sourceIds: ['doc-source'],
      lastObservedAt: LONG_AGO, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: LONG_AGO, updatedAt: LONG_AGO, ...over,
    };
    relationships.push(row);
    return row;
  };
  return { store, sources, elements, relationships, events, evidence, seedElement, seedRelationship };
}

const ev = (seq: number, quote: string) => ({ seq, quote, at: AT });
function input(over: Partial<IncidentObservationInput> = {}): IncidentObservationInput {
  return {
    incidentId: INCIDENT,
    label: 'Acme 12: Checkout 5xx',
    actor: 'system:learning',
    elements: [{ key: 'checkout-api', elementType: 'service', title: 'checkout-api', reasoning: 'Named as the failing service.', evidence: [ev(7, 'pool exhausted')] }],
    relationships: [],
    ...over,
  };
}

describe('PostgresArchitectureMapStore.observeFromIncident (FR-017, FR-018)', () => {
  it('a resource the map does not hold appears as an unconfirmed assumption from that incident, with its evidence', async () => {
    const { store, sources, elements, events, evidence } = makeStore();

    const result = await store.observeFromIncident(TENANT, input());

    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ tenantId: TENANT, origin: 'incident', incidentId: INCIDENT, redactedSummary: 'Acme 12: Checkout 5xx', status: 'processed' });
    expect(elements).toHaveLength(1);
    expect(elements[0]).toMatchObject({ elementType: 'service', elementKey: 'checkout-api', title: 'checkout-api', confidence: 'unconfirmed', status: 'active', sourceIds: [sources[0]['id']], humanCorrected: false });
    expect(result).toEqual({ sourceId: sources[0]['id'], elements: [{ key: 'checkout-api', elementId: elements[0]['id'], title: 'checkout-api', elementType: 'service', isNew: true }], relationships: [] });
    expect(events.map((e) => e['eventType'])).toEqual(['element.created']);
    expect(events[0]).toMatchObject({ actor: 'system:learning', sourceId: sources[0]['id'] });
    expect(evidence).toEqual([expect.objectContaining({ targetType: 'element', targetId: elements[0]['id'], incidentId: INCIDENT, seq: 7, quote: 'pool exhausted', reasoning: 'Named as the failing service.', sourceId: sources[0]['id'] })]);
    expect((evidence[0]['at'] as Date).toISOString()).toBe(AT);
  });

  it('a resource the map already holds gains the incident as evidence and a last-observed time, and nothing else about it changes', async () => {
    const ctx = makeStore();
    const existing = ctx.seedElement({ title: 'Checkout API', summary: 'Handles checkout.', elementType: 'service', confidence: 'established' });
    const before = { ...existing };

    const result = await ctx.store.observeFromIncident(
      TENANT,
      input({ elements: [{ key: 'CHECKOUT-API', elementType: 'data_store', title: 'the checkout thing', reasoning: 'r', evidence: [ev(7, 'pool exhausted')] }] }),
    );

    expect(ctx.elements).toHaveLength(1);
    const after = ctx.elements[0];
    // Unchanged: everything a document or a person said about it. The incident
    // called it a data store with another title; neither is taken.
    for (const key of ['title', 'summary', 'elementType', 'elementKey', 'externalKind', 'confidence', 'status', 'humanCorrected']) expect(after[key]).toEqual(before[key]);
    // Changed: only these three.
    expect(after['sourceIds']).toEqual(['doc-source', ctx.sources[0]['id']]);
    expect((after['lastObservedAt'] as Date).getTime()).toBeGreaterThan(LONG_AGO.getTime());
    expect(after['revision']).not.toBe(before['revision']);
    expect(result.elements).toEqual([{ key: 'CHECKOUT-API', elementId: existing['id'], title: 'Checkout API', elementType: 'service', isNew: false }]);
    expect(ctx.events.map((e) => e['eventType'])).toEqual(['element.observed']);
    expect(ctx.evidence).toHaveLength(1);
  });

  it('a resource a person corrected is untouched: no field, no source, no last-observed time, no event. Its evidence is recorded beside it', async () => {
    const ctx = makeStore();
    const corrected = ctx.seedElement({ title: 'Checkout (owned by payments)', humanCorrected: true });
    const before = JSON.stringify(corrected);

    const result = await ctx.store.observeFromIncident(TENANT, input());

    expect(JSON.stringify(ctx.elements[0])).toBe(before);
    expect(ctx.elements).toHaveLength(1);
    expect(ctx.events).toEqual([]);
    expect(result.elements).toEqual([{ key: 'checkout-api', elementId: corrected['id'], title: 'Checkout (owned by payments)', elementType: 'service', isNew: false }]);
    // The "why" of the resource can still show what this incident saw.
    expect(ctx.evidence).toEqual([expect.objectContaining({ targetType: 'element', targetId: corrected['id'], incidentId: INCIDENT, seq: 7 })]);
  });

  it('never raises a conflict and never changes a status, even for a row already in conflict', async () => {
    const ctx = makeStore();
    const conflicted = ctx.seedElement({ status: 'conflicted' });

    await ctx.store.observeFromIncident(TENANT, input({ elements: [{ key: 'checkout-api', elementType: 'external_dependency', title: 'checkout-api', reasoning: 'r', evidence: [ev(7, 'q')] }] }));

    expect(conflicted['status']).toBe('conflicted');
    expect(ctx.events.map((e) => e['eventType'])).toEqual(['element.observed']);
    expect(ctx.events.some((e) => String(e['eventType']).includes('conflict'))).toBe(false);
  });

  it('a deleted resource is skipped: not revived, not recreated beside itself, no evidence attached', async () => {
    const ctx = makeStore();
    const deleted = ctx.seedElement({ status: 'deleted' });
    const before = JSON.stringify(deleted);

    const result = await ctx.store.observeFromIncident(TENANT, input());

    expect(ctx.elements).toHaveLength(1);
    expect(JSON.stringify(ctx.elements[0])).toBe(before);
    expect(result.elements).toEqual([{ key: 'checkout-api', elementId: null, title: 'checkout-api', elementType: 'service', isNew: false }]);
    expect(ctx.evidence).toEqual([]);
    expect(ctx.events).toEqual([]);
  });

  it('matches by title when the key differs, so a provider-namespaced element is not duplicated', async () => {
    const ctx = makeStore();
    const derived = ctx.seedElement({ elementKey: 'aws:ecs:prod/checkout-api', title: 'checkout-api' });

    const result = await ctx.store.observeFromIncident(TENANT, input());

    expect(ctx.elements).toHaveLength(1);
    expect(result.elements[0]).toMatchObject({ elementId: derived['id'], isNew: false });
  });

  it('a dependency between two resources: created unconfirmed with evidence; the same incident again writes nothing new', async () => {
    const ctx = makeStore();
    const twoWithEdge = input({
      elements: [
        { key: 'checkout-api', elementType: 'service', title: 'checkout-api', reasoning: 'r1', evidence: [ev(7, 'pool exhausted')] },
        { key: 'orders-db', elementType: 'data_store', title: 'Orders database', reasoning: 'r2', evidence: [ev(9, 'db saturated')] },
      ],
      relationships: [{ fromKey: 'checkout-api', toKey: 'orders-db', reasoning: 'requests failed when connections ran out', evidence: [ev(7, 'pool exhausted'), ev(9, 'db saturated')] }],
    });

    const first = await ctx.store.observeFromIncident(TENANT, twoWithEdge);

    expect(ctx.relationships).toHaveLength(1);
    const [from, to] = ctx.elements;
    expect(ctx.relationships[0]).toMatchObject({ fromElementId: from['id'], toElementId: to['id'], relationshipType: 'depends_on', relationshipKey: `${from['id']}::depends_on::${to['id']}`, confidence: 'unconfirmed', status: 'active' });
    expect(first.relationships).toEqual([{ fromKey: 'checkout-api', toKey: 'orders-db', relationshipId: ctx.relationships[0]['id'], fromTitle: 'checkout-api', toTitle: 'Orders database', isNew: true }]);
    expect(ctx.evidence.filter((e) => e['targetType'] === 'relationship').map((e) => e['seq'])).toEqual([7, 9]);

    const counts = { elements: ctx.elements.length, relationships: ctx.relationships.length, events: ctx.events.length, evidence: ctx.evidence.length, sources: ctx.sources.length };
    const second = await ctx.store.observeFromIncident(TENANT, twoWithEdge);

    expect({ elements: ctx.elements.length, relationships: ctx.relationships.length, events: ctx.events.length, evidence: ctx.evidence.length, sources: ctx.sources.length }).toEqual(counts);
    expect(second.elements.map((e) => e.isNew)).toEqual([false, false]);
    expect(second.relationships.map((r) => [r.relationshipId, r.isNew])).toEqual([[ctx.relationships[0]['id'], false]]);
    expect(second.sourceId).toBe(first.sourceId);
  });

  it('a dependency a person corrected is untouched; one that was deleted is skipped; one with an unknown end is not invented', async () => {
    const ctx = makeStore();
    const a = ctx.seedElement({ elementKey: 'checkout-api', title: 'checkout-api' });
    const b = ctx.seedElement({ elementKey: 'orders-db', title: 'Orders database', elementType: 'data_store' });
    const c = ctx.seedElement({ elementKey: 'cache', title: 'Cache', elementType: 'data_store' });
    const corrected = ctx.seedRelationship(a, b, { humanCorrected: true });
    const deleted = ctx.seedRelationship(a, c, { status: 'deleted' });
    const before = [JSON.stringify(corrected), JSON.stringify(deleted)];

    const result = await ctx.store.observeFromIncident(
      TENANT,
      input({
        elements: [],
        relationships: [
          { fromKey: 'checkout-api', toKey: 'orders-db', reasoning: 'r', evidence: [ev(7, 'q')] },
          { fromKey: 'checkout-api', toKey: 'cache', reasoning: 'r', evidence: [ev(7, 'q')] },
          { fromKey: 'checkout-api', toKey: 'nowhere', reasoning: 'r', evidence: [ev(7, 'q')] },
          { fromKey: 'checkout-api', toKey: 'CHECKOUT-API', reasoning: 'r', evidence: [ev(7, 'q')] },
        ],
      }),
    );

    expect([JSON.stringify(ctx.relationships[0]), JSON.stringify(ctx.relationships[1])]).toEqual(before);
    expect(ctx.relationships).toHaveLength(2);
    expect(result.relationships.map((r) => r.relationshipId)).toEqual([corrected['id'], null, null, null]);
    expect(ctx.events).toEqual([]);
    // Evidence only beside the corrected one.
    expect(ctx.evidence.map((e) => e['targetId'])).toEqual([corrected['id']]);
  });

  it('an existing dependency gains evidence and a last-observed time only', async () => {
    const ctx = makeStore();
    const a = ctx.seedElement({ elementKey: 'checkout-api', title: 'checkout-api' });
    const b = ctx.seedElement({ elementKey: 'orders-db', title: 'Orders database', elementType: 'data_store' });
    const rel = ctx.seedRelationship(a, b);

    await ctx.store.observeFromIncident(TENANT, input({ elements: [], relationships: [{ fromKey: 'checkout-api', toKey: 'Orders database', reasoning: 'r', evidence: [ev(7, 'q')] }] }));

    expect(rel).toMatchObject({ confidence: 'established', status: 'active', sourceIds: ['doc-source', ctx.sources[0]['id']] });
    expect((rel['lastObservedAt'] as Date).getTime()).toBeGreaterThan(LONG_AGO.getTime());
    expect(ctx.events.map((e) => e['eventType'])).toEqual(['relationship.observed']);
    // The two elements were only endpoints here: they were not observed themselves.
    expect(a['lastObservedAt']).toBe(LONG_AGO);
    expect(b['lastObservedAt']).toBe(LONG_AGO);
  });

  it('listEvidence returns one target\'s evidence, oldest first, as ISO strings', async () => {
    const ctx = makeStore();
    const result = await ctx.store.observeFromIncident(TENANT, input({ elements: [{ key: 'checkout-api', elementType: 'service', title: 'checkout-api', reasoning: 'r', evidence: [ev(9, 'later'), ev(7, 'earlier')] }] }));
    const rows = await ctx.store.listEvidence(TENANT, { targetType: 'element', targetId: result.elements[0].elementId! });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ incidentId: INCIDENT, quote: expect.any(String), at: AT, reasoning: 'r' });
    expect(await ctx.store.listEvidence(TENANT, { targetType: 'relationship', targetId: result.elements[0].elementId! })).toEqual([]);
  });
});

// Review round 2026-10-02.
describe('PostgresArchitectureMapStore: what a retried pass and the picture need (review round 2026-10-02)', () => {
  const two = (closeSeq?: number): IncidentObservationInput =>
    input({
      ...(closeSeq === undefined ? {} : { closeSeq }),
      elements: [
        { key: 'checkout-api', elementType: 'service', title: 'checkout-api', reasoning: 'r', evidence: [ev(7, 'pool exhausted')] },
        { key: 'orders-db', elementType: 'data_store', title: 'orders-db', reasoning: 'r', evidence: [ev(8, 'connections refused')] },
      ],
      relationships: [{ fromKey: 'checkout-api', toKey: 'orders-db', reasoning: 'r', evidence: [ev(8, 'connections refused')] }],
    });

  it('a pass retried after a crash still reports what its first attempt created as new, so the room card counts it', async () => {
    const ctx = makeStore();
    const first = await ctx.store.observeFromIncident(TENANT, two(12));
    expect(first.elements.map((e) => e.isNew)).toEqual([true, true]);
    expect(first.relationships.map((r) => r.isNew)).toEqual([true]);
    expect(ctx.events.filter((e) => String(e['eventType']).endsWith('.created')).map((e) => (e['payload'] as Row)['closeSeq'])).toEqual([12, 12, 12]);

    // The process died before the review was stored; the pass runs again for the SAME close.
    const retried = await ctx.store.observeFromIncident(TENANT, two(12));

    expect(retried.elements.map((e) => e.isNew)).toEqual([true, true]);
    expect(retried.relationships.map((r) => r.isNew)).toEqual([true]);
    // And it created nothing twice.
    expect(ctx.elements).toHaveLength(2);
    expect(ctx.relationships).toHaveLength(1);
  });

  it('a LATER close of the same incident does not count them as new again, and neither does a caller that names no close', async () => {
    const ctx = makeStore();
    await ctx.store.observeFromIncident(TENANT, two(12));

    const secondClose = await ctx.store.observeFromIncident(TENANT, two(31));
    expect(secondClose.elements.map((e) => e.isNew)).toEqual([false, false]);
    expect(secondClose.relationships.map((r) => r.isNew)).toEqual([false]);

    const unnamed = await ctx.store.observeFromIncident(TENANT, two());
    expect(unnamed.elements.map((e) => e.isNew)).toEqual([false, false]);
  });

  it('a resource another source created is never "new" to an incident that only observed it', async () => {
    const ctx = makeStore();
    ctx.seedElement({ elementKey: 'checkout-api', title: 'checkout-api' });
    const result = await ctx.store.observeFromIncident(TENANT, input({ closeSeq: 12 }));
    expect(result.elements[0].isNew).toBe(false);
    // Retried: still not new (its first event is not this incident's creation).
    expect((await ctx.store.observeFromIncident(TENANT, input({ closeSeq: 12 }))).elements[0].isNew).toBe(false);
  });

  it('evidenceCounts: per target, how many findings and how many distinct incidents, without returning the rows', async () => {
    const ctx = makeStore();
    const OTHER = '33333333-3333-4333-8333-333333333333';
    const a = await ctx.store.observeFromIncident(TENANT, input({ elements: [{ key: 'checkout-api', elementType: 'service', title: 'checkout-api', reasoning: 'r', evidence: [ev(7, 'a'), ev(9, 'b')] }] }));
    await ctx.store.observeFromIncident(TENANT, input({ incidentId: OTHER, label: 'Acme 13', elements: [{ key: 'checkout-api', elementType: 'service', title: 'checkout-api', reasoning: 'r', evidence: [ev(2, 'c')] }] }));

    expect(await ctx.store.evidenceCounts(TENANT)).toEqual([{ targetType: 'element', targetId: a.elements[0].elementId, evidenceCount: 3, incidentCount: 2 }]);
  });
});

describe('PostgresArchitectureMapStore.applyDeletionPass: an incident is not attestation (R9)', () => {
  it('a resource the superseding document dropped is retired although an incident once saw it; one another document still attests only loses the source', async () => {
    const ctx = makeStore();
    const seen = ctx.seedElement({ elementKey: 'legacy-queue', title: 'legacy-queue', sourceIds: ['doc-v1'] });
    const attested = ctx.seedElement({ elementKey: 'orders-db', title: 'orders-db', sourceIds: ['doc-v1', 'aws-inventory'] });
    const assumed = ctx.seedElement({ elementKey: 'cache', title: 'cache', sourceIds: [] });
    // An incident observes all three: its source joins each row's sourceIds.
    await ctx.store.observeFromIncident(TENANT, input({ elements: ['legacy-queue', 'orders-db', 'cache'].map((key) => ({ key, elementType: 'service' as const, title: key, reasoning: 'r', evidence: [ev(7, 'q')] })) }));
    const incidentSource = ctx.sources[0]['id'] as string;
    expect(seen['sourceIds']).toEqual(['doc-v1', incidentSource]);

    // doc-v2 supersedes doc-v1 and names none of them.
    await ctx.store.applyDeletionPass(TENANT, 'doc-v1', 'doc-v2', [], []);

    expect(seen).toMatchObject({ status: 'deleted' });
    expect(attested).toMatchObject({ status: 'active', sourceIds: ['aws-inventory', incidentSource] });
    // Known from the incident alone, never from the superseded document: not this pass's to touch.
    expect(assumed).toMatchObject({ status: 'active', sourceIds: [incidentSource] });
  });

  it('the same holds for a dependency', async () => {
    const ctx = makeStore();
    const a = ctx.seedElement({ elementKey: 'checkout-api', title: 'checkout-api', sourceIds: ['doc-v1', 'doc-other'] });
    const b = ctx.seedElement({ elementKey: 'orders-db', title: 'orders-db', sourceIds: ['doc-v1', 'doc-other'] });
    const rel = ctx.seedRelationship(a, b, { sourceIds: ['doc-v1'] });
    await ctx.store.observeFromIncident(TENANT, input({ elements: [], relationships: [{ fromKey: 'checkout-api', toKey: 'orders-db', reasoning: 'r', evidence: [ev(7, 'q')] }] }));
    expect(rel['sourceIds']).toEqual(['doc-v1', ctx.sources[0]['id']]);

    await ctx.store.applyDeletionPass(TENANT, 'doc-v1', 'doc-v2', ['checkout-api', 'orders-db'], []);

    expect(rel).toMatchObject({ status: 'deleted' });
  });
});
