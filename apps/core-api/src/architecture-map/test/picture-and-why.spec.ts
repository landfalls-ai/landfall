// picture-and-why.spec.ts: specs/20261002-second-brain-learning-cycle
// (contracts/rest.md section 3, FR-020). `ArchitectureMapService.getPicture`,
// `whyElement` and `whyRelationship` over a hand-built store: the shapes the
// Architecture view is built against, and the one distinction it draws, what
// was ASSUMED from incidents against what is KNOWN from inventory or documents.
import { NotFoundException } from '@nestjs/common';
import type { ArchitectureElement, ArchitectureEvent, ArchitectureEvidence, ArchitectureMapStore, ArchitectureRelationship, ArchitectureSource } from '@landfall/architecture-map';
import { ArchitectureMapService } from '../architecture-map.service';

const TENANT = '11111111-1111-4111-8111-111111111111';
const INCIDENT_A = '22222222-2222-4222-8222-222222222222';
const INCIDENT_B = '33333333-3333-4333-8333-333333333333';
const AT = '2026-10-01T09:00:00.000Z';
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: async (_prisma: unknown, slug: string) => (slug === 'acme' ? '11111111-1111-4111-8111-111111111111' : null),
  orgByTenantId: async () => ({ name: 'Acme Co' }),
  withTenant: async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({
      incident: {
        findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
          [
            { id: '22222222-2222-4222-8222-222222222222', number: 12, title: 'Checkout 5xx' },
            { id: '33333333-3333-4333-8333-333333333333', number: 19, title: 'Checkout 5xx again' },
          ].filter((i) => where.id.in.includes(i.id)),
      },
    }),
}));

function source(id: string, over: Partial<ArchitectureSource>): ArchitectureSource {
  return {
    id, tenantId: TENANT, origin: 'upload', domain: 'infrastructure', filename: null, contentType: null, objectKey: null, redactedText: null, redactedSummary: null,
    sha256: null, sizeBytes: null, status: 'processed', failureReason: null, secretsRedactedCount: 0, supersedesSourceId: null, connectionId: null,
    integrationId: null, incidentId: null, uploadedByUserId: null, uploadedByName: null, createdAt: AT, updatedAt: AT, ...over,
  };
}
function element(n: number, over: Partial<ArchitectureElement>): ArchitectureElement {
  return {
    id: uuid(n), tenantId: TENANT, elementType: 'service', externalKind: null, elementKey: `el-${n}`, title: `Element ${n}`, summary: '', confidence: 'established',
    status: 'active', revision: 1, sourceIds: [], lastObservedAt: AT, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: AT, updatedAt: AT, ...over,
  };
}
function relationship(n: number, from: ArchitectureElement, to: ArchitectureElement, over: Partial<ArchitectureRelationship> = {}): ArchitectureRelationship {
  return {
    id: uuid(n), tenantId: TENANT, fromElementId: from.id, toElementId: to.id, relationshipType: 'depends_on', relationshipKey: `${from.id}::depends_on::${to.id}`,
    confidence: 'unconfirmed', status: 'active', revision: 1, sourceIds: [], lastObservedAt: AT, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: AT, updatedAt: AT, ...over,
  };
}
function evidenceRow(targetType: 'element' | 'relationship', targetId: string, incidentId: string, seq: number, quote: string): ArchitectureEvidence {
  return { id: `ev-${targetId}-${incidentId}-${seq}`, tenantId: TENANT, targetType, targetId, incidentId, seq, quote, reasoning: `because of finding ${seq}`, sourceId: 'src-incident-a', at: AT, createdAt: AT };
}
function event(targetType: 'element' | 'relationship', targetId: string, seq: number, eventType: ArchitectureEvent['eventType'], sourceId: string | null): ArchitectureEvent {
  return { id: `e-${targetId}-${seq}`, tenantId: TENANT, targetType, targetId, seq, eventType, actor: 'system', sourceId, payload: {}, createdAt: AT };
}

/** A map with one of each: known from a document, known from inventory, known
 * from both and seen in an incident, assumed from incidents only, hand-made. */
function world() {
  const sources = [
    source('src-doc', { origin: 'upload', filename: 'architecture.md' }),
    source('src-aws', { origin: 'derived', integrationId: 'AWS', connectionId: 'prod', redactedSummary: 'aws (prod)' }),
    source('src-incident-a', { origin: 'incident', incidentId: INCIDENT_A, redactedSummary: 'Acme Co 12: Checkout 5xx' }),
    source('src-incident-b', { origin: 'incident', incidentId: INCIDENT_B, redactedSummary: 'Acme Co 19: Checkout 5xx again' }),
  ];
  const checkout = element(1, { elementKey: 'checkout-api', title: 'checkout-api', sourceIds: ['src-doc', 'src-incident-a'], humanCorrected: true, summary: 'Handles checkout.' });
  const ordersDb = element(2, { elementKey: 'orders-db', title: 'Orders database', elementType: 'data_store', sourceIds: ['src-aws'] });
  const cache = element(3, { elementKey: 'cache', title: 'Cache', elementType: 'data_store', confidence: 'unconfirmed', sourceIds: ['src-incident-a', 'src-incident-b'] });
  const manual = element(4, { elementKey: 'ledger', title: 'Ledger', sourceIds: [], createdByName: 'Dana Ops', humanCorrected: true });
  const elements = [checkout, ordersDb, cache, manual];
  const assumedEdge = relationship(10, checkout, cache, { sourceIds: ['src-incident-a'] });
  const knownEdge = relationship(11, checkout, ordersDb, { confidence: 'established', sourceIds: ['src-doc', 'src-incident-b'] });
  // An edge to an element that is no longer active must not be drawn.
  const dangling = relationship(12, checkout, element(99, { status: 'deleted' }), { sourceIds: ['src-doc'] });
  const relationships = [assumedEdge, knownEdge, dangling];
  const evidence = [
    evidenceRow('element', cache.id, INCIDENT_A, 7, 'the cache evicted everything'),
    evidenceRow('element', cache.id, INCIDENT_A, 9, 'cache misses spiked'),
    evidenceRow('element', cache.id, INCIDENT_B, 3, 'the cache evicted everything again'),
    evidenceRow('element', checkout.id, INCIDENT_A, 7, 'checkout slowed'),
    evidenceRow('relationship', assumedEdge.id, INCIDENT_A, 7, 'checkout slowed when the cache emptied'),
  ];
  const events = [
    event('element', cache.id, 1, 'element.created', 'src-incident-a'),
    event('element', cache.id, 2, 'element.observed', 'src-incident-b'),
    event('element', checkout.id, 1, 'element.created', 'src-doc'),
    event('element', checkout.id, 2, 'element.corrected', null),
    event('relationship', assumedEdge.id, 1, 'relationship.created', 'src-incident-a'),
  ];
  const store = {
    listActiveElements: jest.fn(async () => elements),
    listActiveRelationships: jest.fn(async () => relationships),
    listSources: jest.fn(async () => sources),
    listEvidence: jest.fn(async (_t: string, target?: { targetType: string; targetId: string }) => evidence.filter((e) => !target || (e.targetType === target.targetType && e.targetId === target.targetId))),
    listEvents: jest.fn(async (_t: string, targetType: string, targetId: string) => events.filter((e) => e.targetType === targetType && e.targetId === targetId)),
    // What the database's grouped count answers: per target, how many rows and how many distinct incidents.
    evidenceCounts: jest.fn(async () => {
      const byTarget = new Map<string, { targetType: 'element' | 'relationship'; targetId: string; evidenceCount: number; incidents: Set<string> }>();
      for (const e of evidence) {
        const row = byTarget.get(`${e.targetType}:${e.targetId}`) ?? { targetType: e.targetType, targetId: e.targetId, evidenceCount: 0, incidents: new Set<string>() };
        row.evidenceCount += 1;
        row.incidents.add(e.incidentId);
        byTarget.set(`${e.targetType}:${e.targetId}`, row);
      }
      return [...byTarget.values()].map((r) => ({ targetType: r.targetType, targetId: r.targetId, evidenceCount: r.evidenceCount, incidentCount: r.incidents.size }));
    }),
    getElement: jest.fn(async (_t: string, id: string) => [...elements, element(99, { status: 'deleted' })].find((e) => e.id === id) ?? null),
    getRelationship: jest.fn(async (_t: string, id: string) => relationships.find((r) => r.id === id) ?? null),
    getSource: jest.fn(async (_t: string, id: string) => sources.find((s) => s.id === id) ?? null),
    applyDeletionPass: jest.fn(async (..._args: unknown[]): Promise<void> => undefined),
    deleteSource: jest.fn(async (): Promise<void> => undefined),
  };
  const service = new ArchitectureMapService({} as never, { delete: jest.fn() } as never, {} as never, store as unknown as ArchitectureMapStore);
  return { service, store, checkout, ordersDb, cache, manual, assumedEdge, knownEdge, dangling };
}

describe('ArchitectureMapService.getPicture (contracts/rest.md section 3)', () => {
  it('returns each active resource with where it is known from, and marks as assumed only what incidents alone revealed', async () => {
    const w = world();
    const { nodes } = await w.service.getPicture('acme');
    expect(nodes).toEqual([
      { id: w.checkout.id, key: 'checkout-api', type: 'service', title: 'checkout-api', confidence: 'established', humanCorrected: true, origins: ['document', 'incident'], assumed: false, evidenceCount: 1, incidentCount: 1, lastObservedAt: AT },
      { id: w.ordersDb.id, key: 'orders-db', type: 'data_store', title: 'Orders database', confidence: 'established', humanCorrected: false, origins: ['aws'], assumed: false, evidenceCount: 0, incidentCount: 0, lastObservedAt: AT },
      { id: w.cache.id, key: 'cache', type: 'data_store', title: 'Cache', confidence: 'unconfirmed', humanCorrected: false, origins: ['incident'], assumed: true, evidenceCount: 3, incidentCount: 2, lastObservedAt: AT },
      { id: w.manual.id, key: 'ledger', type: 'service', title: 'Ledger', confidence: 'established', humanCorrected: true, origins: ['manual'], assumed: false, evidenceCount: 0, incidentCount: 0, lastObservedAt: AT },
    ]);
  });

  it('returns each dependency between two drawn resources, by node id, and leaves out one whose end is not in the picture', async () => {
    const w = world();
    const { edges } = await w.service.getPicture('acme');
    expect(edges).toEqual([
      { id: w.assumedEdge.id, from: w.checkout.id, to: w.cache.id, type: 'depends_on', origins: ['incident'], assumed: true, evidenceCount: 1, incidentCount: 1, lastObservedAt: AT },
      { id: w.knownEdge.id, from: w.checkout.id, to: w.ordersDb.id, type: 'depends_on', origins: ['document', 'incident'], assumed: false, evidenceCount: 0, incidentCount: 0, lastObservedAt: AT },
    ]);
  });

  it('404s for an organization that does not exist', async () => {
    await expect(world().service.getPicture('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ArchitectureMapService.whyElement / whyRelationship (FR-020)', () => {
  it('a resource assumed from incidents: the findings quoted with their incidents, the sources, the history', async () => {
    const w = world();
    const why = await w.service.whyElement('acme', w.cache.id);
    expect(why.target).toEqual({ kind: 'element', id: w.cache.id, title: 'Cache', type: 'data_store', summary: null, confidence: 'unconfirmed', humanCorrected: false, assumed: true });
    expect(why.evidence).toEqual([
      { incidentId: INCIDENT_A, incidentDisplayId: 'Acme Co 12', incidentTitle: 'Checkout 5xx', seq: 7, quote: 'the cache evicted everything', reasoning: 'because of finding 7', at: AT },
      { incidentId: INCIDENT_A, incidentDisplayId: 'Acme Co 12', incidentTitle: 'Checkout 5xx', seq: 9, quote: 'cache misses spiked', reasoning: 'because of finding 9', at: AT },
      { incidentId: INCIDENT_B, incidentDisplayId: 'Acme Co 19', incidentTitle: 'Checkout 5xx again', seq: 3, quote: 'the cache evicted everything again', reasoning: 'because of finding 3', at: AT },
    ]);
    expect(why.sources).toEqual([
      { origin: 'incident', label: 'Acme Co 12: Checkout 5xx', addedAt: AT },
      { origin: 'incident', label: 'Acme Co 19: Checkout 5xx again', addedAt: AT },
    ]);
    expect(why.history).toEqual([
      { at: AT, type: 'element.created', summary: 'Assumed from an incident: Acme Co 12: Checkout 5xx.' },
      { at: AT, type: 'element.observed', summary: 'Seen again in an incident: Acme Co 19: Checkout 5xx again.' },
    ]);
  });

  it('a resource known from a document and corrected by a person is not assumed, and says both', async () => {
    const w = world();
    const why = await w.service.whyElement('acme', w.checkout.id);
    expect(why.target).toMatchObject({ assumed: false, humanCorrected: true, summary: 'Handles checkout.' });
    expect(why.sources).toEqual([
      { origin: 'document', label: 'architecture.md', addedAt: AT },
      { origin: 'incident', label: 'Acme Co 12: Checkout 5xx', addedAt: AT },
    ]);
    expect(why.history.map((h) => h.summary)).toEqual(['Read from a document: architecture.md.', 'Corrected by a person.']);
    expect(why.evidence).toHaveLength(1);
  });

  it('a dependency: named by its two ends, with the finding it was assumed from', async () => {
    const w = world();
    const why = await w.service.whyRelationship('acme', w.assumedEdge.id);
    expect(why.target).toEqual({ kind: 'relationship', id: w.assumedEdge.id, title: 'checkout-api depends on Cache', type: 'depends_on', confidence: 'unconfirmed', humanCorrected: false, fromTitle: 'checkout-api', toTitle: 'Cache', assumed: true });
    expect(why.evidence).toEqual([{ incidentId: INCIDENT_A, incidentDisplayId: 'Acme Co 12', incidentTitle: 'Checkout 5xx', seq: 7, quote: 'checkout slowed when the cache emptied', reasoning: 'because of finding 7', at: AT }]);
    expect(why.history).toEqual([{ at: AT, type: 'relationship.created', summary: 'Assumed from an incident: Acme Co 12: Checkout 5xx.' }]);

    const known = await w.service.whyRelationship('acme', w.knownEdge.id);
    expect(known.target).toMatchObject({ assumed: false, title: 'checkout-api depends on Orders database' });
    expect(known.evidence).toEqual([]);
  });

  it('404s for a resource or dependency that does not exist, was deleted, or whose id is not an id', async () => {
    const w = world();
    await expect(w.service.whyElement('acme', uuid(555))).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.service.whyElement('acme', uuid(99))).rejects.toBeInstanceOf(NotFoundException); // deleted
    await expect(w.service.whyElement('acme', 'checkout-api')).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.service.whyRelationship('acme', uuid(556))).rejects.toBeInstanceOf(NotFoundException);
    await expect(w.service.whyRelationship('acme', 'x')).rejects.toBeInstanceOf(NotFoundException);
    expect(w.store.getElement).toHaveBeenCalledTimes(2); // never asked the store about a non-id
  });
});

describe('ArchitectureMapService.listSources', () => {
  it('lists the documents and connections a person manages, never an incident\'s source row', async () => {
    const w = world();
    expect((await w.service.listSources('acme')).map((s) => s.id)).toEqual(['src-doc', 'src-aws']);
  });
});

describe('ArchitectureMapService.getPicture reads counts, not rows (review round 2026-10-02)', () => {
  it('asks the store for grouped counts and never loads the evidence rows', async () => {
    const w = world();
    await w.service.getPicture('acme');
    expect(w.store.evidenceCounts).toHaveBeenCalledTimes(1);
    expect(w.store.listEvidence).not.toHaveBeenCalled();
  });
});

describe('ArchitectureMapService.deleteSource: an incident is not attestation (R9)', () => {
  it('a resource known from the deleted document and seen in an incident does not survive on the incident alone', async () => {
    const w = world();
    await w.service.deleteSource('acme', 'src-doc');

    const [, superseded, , survivingElementKeys, survivingRelationshipKeys] = w.store.applyDeletionPass.mock.calls[0] as [string, string, string, string[], string[]];
    expect(superseded).toBe('src-doc');
    // checkout-api is [document, incident]: with the document gone, nothing attests it.
    expect(survivingElementKeys).not.toContain('checkout-api');
    // knownEdge is [document, incident B] and dangling is [document]: neither survives.
    expect(survivingRelationshipKeys).toEqual([]);
    expect(w.store.deleteSource).toHaveBeenCalledWith(TENANT, 'src-doc');
  });

  it('what the inventory attests survives the deletion of a document', async () => {
    const w = world();
    w.ordersDb.sourceIds = ['src-doc', 'src-aws'];
    await w.service.deleteSource('acme', 'src-doc');
    const survivingElementKeys = (w.store.applyDeletionPass.mock.calls[0] as unknown[])[3] as string[];
    expect(survivingElementKeys).toContain('orders-db');
  });
});
