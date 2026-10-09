// zep-memory-conformance.integration-spec.ts — runs @landfall/org-memory's
// shared conformance battery against Zep Cloud (pluggable-core T077,
// research.md R15). Zep Community Edition is discontinued, so there is no
// container to start: this suite needs a real `ZEP_API_KEY` and is SKIPPED
// entirely without one (`describe.skip`), leaving the recorded-fixture unit
// spec (src/org-memory/zep/zep-mapping.spec.ts) as the always-on coverage.
//
// Postgres is still started: the Zep store composes the Postgres store for
// its citation side table, and `freshTenant()` is a real organization.
//
// Zep processes episodes asynchronously, so the graph-search half
// (`temporal` window on a hit) may lag a just-written entry; the retriever's
// lexical floor keeps `findRelevant` deterministic, and the temporal check
// waits for the edge to appear before asserting.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { ZepClient } from '@getzep/zep-cloud';
import type { EmbeddingProvider } from '@landfall/org-memory';
import { runMemoryConformance, type MemoryConformanceHarness } from '@landfall/org-memory/conformance';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { PostgresMemoryRetriever } from '../../src/org-memory/postgres-memory-retriever';
import { PostgresMemoryStore } from '../../src/org-memory/postgres-memory-store';
import { ZepMemoryRetriever } from '../../src/org-memory/zep/zep-memory-retriever';
import { ZepMemoryStore } from '../../src/org-memory/zep/zep-memory-store';
import { graphIdFor } from '../../src/org-memory/zep/zep-mapping';

const ZEP_API_KEY = (process.env.ZEP_API_KEY ?? '').trim();
const describeWithKey = ZEP_API_KEY ? describe : describe.skip;

jest.setTimeout(180_000);

const noEmbedder: EmbeddingProvider = { dimensions: 1024, embed: async () => null };

describeWithKey('Zep memory implementations (conformance on Zep Cloud; needs ZEP_API_KEY)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  let client: ZepClient;
  let store: ZepMemoryStore;
  let retriever: ZepMemoryRetriever;
  const createdTenants: string[] = [];
  let seq = 0;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, 'zep-memory-conformance@example.com');
    client = new ZepClient({ apiKey: ZEP_API_KEY });
    const citations = new PostgresMemoryStore(stack.prisma, new PostgresMemoryRetriever(stack.prisma, noEmbedder));
    store = new ZepMemoryStore(client, citations);
    retriever = new ZepMemoryRetriever(client, store);
  });

  afterAll(async () => {
    // Leave no per-test graphs behind on the shared Zep project.
    for (const tenantId of createdTenants) {
      await client.graph.delete(graphIdFor(tenantId)).catch(() => undefined);
    }
    await stack?.stop();
  });

  async function freshTenant(): Promise<string> {
    const slug = `zep-conf-${randomUUID().slice(0, 8)}`;
    const res = await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Zep Conformance ${slug}`, slug })
      .expect(201);
    createdTenants.push(res.body.id as string);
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
    admittedRef: () => ({ incidentId: randomUUID(), seq: ++seq }),
    unadmittedRef: () => ({ incidentId: randomUUID(), seq: ++seq }),
    // Zep stores entry states, not events: `listEvents` answers empty, and the
    // battery's history assertions are skipped (20261002).
    keepsHistory: false,
  };

  runMemoryConformance(() => harness);

  it('creates the tenant graph lazily on first touch (landfall-<tenantId>)', async () => {
    const tenant = await freshTenant();
    await expect(client.graph.get(graphIdFor(tenant))).rejects.toMatchObject({ statusCode: 404 });
    await store.createManual(tenant, { subjectType: 'service', subjectKey: 'lazy', title: 't', summary: 's', tags: [] }, randomUUID(), 'Ada');
    const graph = await client.graph.get(graphIdFor(tenant));
    expect(graph.graphId).toBe(graphIdFor(tenant));
  });

  it('capabilities(): Zep embeds and extracts itself and keeps a validity window', () => {
    expect(store.capabilities()).toEqual({ embeddingDimensions: null, temporal: true, extractsItself: true });
    expect(retriever.capabilities()).toEqual(store.capabilities());
  });
});
