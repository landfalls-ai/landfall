// postgres-memory-conformance.integration-spec.ts — runs @landfall/org-memory's
// shared conformance battery against the real Postgres + pgvector
// implementations (pluggable-core T077; plugin-contract §5: production
// implementations run the suite in the integration project against real
// backing services). Testcontainers `pgvector/pgvector:pg16` via
// `startStack()` (the `org_memory_*` tables carry a real FK to
// `organizations`, so each `freshTenant()` is a genuinely onboarded org, the
// same way postgres-context-driver-conformance creates real incidents).
//
// The store and retriever are built directly over the stack's PrismaService
// with an embedding-provider FAKE of `dimensions: 1024` (a deterministic
// vector, so `findRelevantByEmbedding` runs the real pgvector query), and a
// second retriever over an embedder that always throws for the degraded path.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { EmbeddingProvider } from '@landfall/org-memory';
import { runMemoryConformance, type MemoryConformanceHarness } from '@landfall/org-memory/conformance';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { PostgresMemoryRetriever } from '../../src/org-memory/postgres-memory-retriever';
import { PostgresMemoryStore } from '../../src/org-memory/postgres-memory-store';

jest.setTimeout(180_000);

/** A unit vector whose direction depends only on the text's first byte —
 * every entry from this suite lands within MAX_VECTOR_DISTANCE of a query
 * starting with the same letter, so the vector half genuinely participates. */
const fakeEmbedder: EmbeddingProvider = {
  dimensions: 1024,
  embed: async (text: string) => {
    const v = new Array<number>(1024).fill(0);
    v[text.charCodeAt(0) % 1024] = 1;
    return v;
  },
};

const failingEmbedder: EmbeddingProvider = {
  dimensions: 1024,
  embed: async () => {
    throw new Error('simulated embedder outage');
  },
};

describe('Postgres memory implementations (conformance on Testcontainers Postgres + pgvector)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  let store: PostgresMemoryStore;
  let retriever: PostgresMemoryRetriever;
  let seq = 0;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'memory-conformance@example.com');
    retriever = new PostgresMemoryRetriever(stack.prisma, fakeEmbedder);
    store = new PostgresMemoryStore(stack.prisma, retriever);
  });

  afterAll(async () => {
    await stack?.stop();
  });

  async function freshTenant(): Promise<string> {
    const slug = `mem-conf-${randomUUID().slice(0, 8)}`;
    const res = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Memory Conformance ${slug}`, slug })
      .expect(201);
    return res.body.id as string;
  }

  const harness: MemoryConformanceHarness = {
    get store() {
      return store;
    },
    get retriever() {
      return retriever;
    },
    freshTenant,
    // Soft references: `source_incident_id` / `citing_incident_id` are uuid
    // columns without an FK, so a fresh uuid is a valid ref here.
    admittedRef: () => ({ incidentId: randomUUID(), seq: ++seq }),
    unadmittedRef: () => ({ incidentId: randomUUID(), seq: ++seq }),
    retrieverWithFailingEmbedder: () => new PostgresMemoryRetriever(stack.prisma, failingEmbedder),
  };

  runMemoryConformance(() => harness);

  it('capabilities() declares the vector(1024) column honestly, matching the provider it was resolved with', () => {
    expect(store.capabilities()).toEqual({ embeddingDimensions: 1024, temporal: false, extractsItself: false });
    expect(retriever.capabilities()).toEqual(store.capabilities());
    expect(store.capabilities().embeddingDimensions).toBe(fakeEmbedder.dimensions);
  });

  it('indexEntry writes a real pgvector embedding that findRelevantByEmbedding then finds (Postgres-specific)', async () => {
    const tenant = await freshTenant();
    const created = await store.createManual(tenant, { subjectType: 'service', subjectKey: `vec-${randomUUID().slice(0, 6)}`, title: 'zeta pool exhausted', summary: 'zeta ran out of connections', tags: ['zeta'] }, randomUUID(), 'Ada');
    await retriever.indexEntry(tenant, { id: created.id, title: created.title, summary: created.summary });
    const ids = await retriever.findRelevantByEmbedding(tenant, (await fakeEmbedder.embed('zeta'))!, 25);
    expect(ids).toContain(created.id);
    const result = await retriever.findRelevant(tenant, 'zeta pool exhausted', { limit: 5 });
    const hit = result.entries.find((r) => r.entry.id === created.id);
    expect(hit).toMatchObject({ lexical: true, vector: true });
    expect(result.degraded).toBe(false);
  });
});
