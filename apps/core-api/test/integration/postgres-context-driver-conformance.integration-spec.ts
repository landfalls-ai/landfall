// postgres-context-driver.conformance.spec.ts — feature 117 (Testcontainers:
// real Postgres + Redis). Runs the SAME driver-agnostic conformance suite
// (@landfall/cxi) against the real, DI-wired PostgresContextDriver — proving
// the reference driver actually satisfies the contract it claims to, not
// just that it compiles (research.md R6; T014 of tasks.md).
//
// `freshScope`/`crossTenantScope` create REAL incidents/organizations over
// HTTP first (unlike InMemoryContextDriver, this driver's append()/read()
// require a genuinely-existing `incidents` row — appendEventInTx's own
// existence check, unchanged by this feature).
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { runContextDriverConformance, type ConformanceHarness } from '@landfall/cxi';
import type { ContextScope } from '@landfall/cxi';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { PostgresContextDriver } from '../../src/edge/postgres-context-driver';

describe('PostgresContextDriver conformance (feature 117)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let driver: PostgresContextDriver;
  let tokenA: string;
  let orgA: { id: string; slug: string };
  let tokenB: string;
  let orgB: { id: string; slug: string };

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    driver = stack.app.get(PostgresContextDriver);

    tokenA = await onboardUser(stack.app, 'cxi-conformance-a@example.com');
    const slugA = `cxi-conformance-a-${randomUUID().slice(0, 8)}`;
    const resA = await request(server).post('/onboarding/organizations').set(bearer(tokenA)).send({ name: 'CXI Conformance A', slug: slugA }).expect(201);
    orgA = { id: resA.body.id as string, slug: slugA };

    tokenB = await onboardUser(stack.app, 'cxi-conformance-b@example.com');
    const slugB = `cxi-conformance-b-${randomUUID().slice(0, 8)}`;
    const resB = await request(server).post('/onboarding/organizations').set(bearer(tokenB)).send({ name: 'CXI Conformance B', slug: slugB }).expect(201);
    orgB = { id: resB.body.id as string, slug: slugB };
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  function bearer(t: string): { Authorization: string } {
    return { Authorization: `Bearer ${t}` };
  }

  async function openIncident(slug: string, token: string): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(bearer(token))
      .send({ title: `[cxi-conformance] ${randomUUID()}`, entityHint: 'service:core-api', severity: 'sev3' })
      .expect(201);
    return t.body.incidentId as string;
  }

  const harness: ConformanceHarness = {
    driver: null as unknown as PostgresContextDriver, // set in beforeAll below via a getter shim
    async freshScope(): Promise<ContextScope> {
      const incidentId = await openIncident(orgA.slug, tokenA);
      return { tenantId: orgA.id, incidentId };
    },
    crossTenantScope(scope: ContextScope): ContextScope {
      // A REAL other tenant, but the SAME incidentId — orgB genuinely exists
      // and genuinely never created this incident, so this is the honest
      // "wrong tenant" case RLS must refuse (SC-004), not a fabricated id.
      return { tenantId: orgB.id, incidentId: scope.incidentId };
    },
  };

  // `driver` isn't known until `beforeAll` resolves it from the DI container —
  // the suite reads `harness.driver` lazily via this getter so it always sees
  // the real instance, not the `null` placeholder above.
  Object.defineProperty(harness, 'driver', { get: () => driver });

  runContextDriverConformance(() => harness);

  it('a genuinely unknown incident id is refused by append/read/head (Postgres-specific: the driver has a real incidents table to check against — research.md R6/B4)', async () => {
    const scope: ContextScope = { tenantId: orgA.id, incidentId: randomUUID() };
    await expect(driver.read(scope)).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
    await expect(driver.head(scope)).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
    await expect(driver.append(scope, { type: 'edge.finding', payload: { text: 'x' } }, randomUUID())).rejects.toMatchObject({ name: 'ContextDriverNotFoundError' });
  }, 30_000);

  it('capabilities() declares nativeTenantIsolation: true, honestly (RLS backs it)', () => {
    expect(driver.capabilities()).toEqual({ logConditionalAppend: true, presence: true, nativeTenantIsolation: true });
  });
});
