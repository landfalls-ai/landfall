// in-memory.conformance.spec.ts — runs the shared memory conformance battery
// (../conformance/memory-conformance.ts) against the in-memory pair
// (pluggable-core T076; plugin-contract §5: the in-memory implementation passes
// the suite in the lib's own Jest project).
import { randomUUID } from 'node:crypto';
import { InMemoryMemoryStore } from '../src/in-memory/store';
import { InMemoryMemoryRetriever } from '../src/in-memory/retriever';
import { runMemoryConformance, type MemoryConformanceHarness } from '../conformance/memory-conformance';

const store = new InMemoryMemoryStore();
const retriever = new InMemoryMemoryRetriever(store);
let seq = 0;

const harness: MemoryConformanceHarness = {
  store,
  retriever,
  freshTenant: () => randomUUID(),
  admittedRef: () => ({ incidentId: randomUUID(), seq: ++seq }),
  unadmittedRef: () => ({ incidentId: randomUUID(), seq: ++seq }),
};

runMemoryConformance(() => harness);

describe('in-memory memory specifics', () => {
  it('both in-memory implementations refuse to construct under NODE_ENV=production', () => {
    expect(() => new InMemoryMemoryStore({ nodeEnv: 'production' })).toThrow(/must never be used in production/);
    expect(() => new InMemoryMemoryRetriever(store, { nodeEnv: 'production' })).toThrow(/must never be used in production/);
  });

  it('declares no embedding dimension, no temporal model, no self-extraction', () => {
    expect(store.capabilities()).toEqual({ embeddingDimensions: null, temporal: false, extractsItself: false });
    expect(retriever.capabilities()).toEqual(store.capabilities());
    expect(store.name).toBe('memory');
  });

  it('two stores do not share state (no accidental global state)', async () => {
    const a = new InMemoryMemoryStore();
    const b = new InMemoryMemoryStore();
    const tenant = randomUUID();
    await a.createManual(tenant, { subjectType: 'service', subjectKey: 'iso', title: 't', summary: 's', tags: [] }, 'u', 'U');
    expect(await b.listAll(tenant)).toEqual([]);
  });
});
