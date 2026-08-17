// cxi-grpc-driver-conformance.integration-spec.ts — feature 118 (CXI-2) US2's
// own primary correctness bar (spec.md SC-002): the EXISTING, UNMODIFIED
// `libs/cxi/conformance/conformance-suite.ts` — already proven against
// PostgresContextDriver and InMemoryContextDriver — run a THIRD time against
// GrpcContextDriver talking to a REAL, separate server process wrapping the
// same PostgresContextDriver. Mirrors
// postgres-context-driver-conformance.integration-spec.ts's own harness shape
// exactly (spec.md's own Clarifications session, Q1: "a new thin harness
// spec, suite unmodified" — the ONLY option consistent with SC-002).
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import {
  runContextDriverConformance,
  ContextDriverConflictError,
  ContextDriverNotFoundError,
  ContextDriverUnavailableError,
  type ConformanceHarness,
} from '@landfall/cxi';
import type { ContextScope } from '@landfall/cxi';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { CxiGrpcServerProcess } from './cxi-grpc-server-process';
import { GrpcContextDriver } from '../../src/edge/grpc-context-driver';

describe('GrpcContextDriver conformance (feature 118, CXI-2) — a real, separate server process', () => {
  jest.setTimeout(180_000);

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let grpcServer: CxiGrpcServerProcess;
  let driver: GrpcContextDriver;
  let tokenA: string;
  let orgA: { id: string; slug: string };
  let tokenB: string;
  let orgB: { id: string; slug: string };

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    tokenA = await onboardUser(stack.app, 'cxi-grpc-conformance-a@example.com');
    const slugA = `cxi-grpc-conformance-a-${randomUUID().slice(0, 8)}`;
    const resA = await request(server).post('/onboarding/organizations').set(bearer(tokenA)).send({ name: 'CXI gRPC Conformance A', slug: slugA }).expect(201);
    orgA = { id: resA.body.id as string, slug: slugA };

    tokenB = await onboardUser(stack.app, 'cxi-grpc-conformance-b@example.com');
    const slugB = `cxi-grpc-conformance-b-${randomUUID().slice(0, 8)}`;
    const resB = await request(server).post('/onboarding/organizations').set(bearer(tokenB)).send({ name: 'CXI gRPC Conformance B', slug: slugB }).expect(201);
    orgB = { id: resB.body.id as string, slug: slugB };

    // A real, separate OS process wrapping the SAME Postgres/Redis this
    // stack's own in-process driver would use — research.md R8.
    grpcServer = await CxiGrpcServerProcess.start();
    driver = await GrpcContextDriver.connect(grpcServer.endpoint);
  }, 180_000);

  afterAll(async () => {
    // driver isn't DI-managed here (constructed directly, not resolved from
    // a NestJS container), so nothing calls onModuleDestroy() automatically
    // — a post-merge Fable review found the channel was never closed.
    driver?.onModuleDestroy();
    await grpcServer?.stop();
    await stack?.app?.close();
  });

  function bearer(t: string): { Authorization: string } {
    return { Authorization: `Bearer ${t}` };
  }

  async function openIncident(slug: string, token: string): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(bearer(token))
      .send({ title: `[cxi-grpc-conformance] ${randomUUID()}`, entityHint: 'service:core-api', severity: 'sev3' })
      .expect(201);
    return t.body.incidentId as string;
  }

  const harness: ConformanceHarness = {
    driver: null as unknown as GrpcContextDriver,
    async freshScope(): Promise<ContextScope> {
      const incidentId = await openIncident(orgA.slug, tokenA);
      return { tenantId: orgA.id, incidentId };
    },
    crossTenantScope(scope: ContextScope): ContextScope {
      return { tenantId: orgB.id, incidentId: scope.incidentId };
    },
  };
  Object.defineProperty(harness, 'driver', { get: () => driver });

  runContextDriverConformance(() => harness);

  // SC-004 requires the concrete error CLASS, verified via `instanceof` —
  // NOT a matching `.name` string (spec.md's own wording, and tasks.md's own
  // T029 record claimed this was already true here; a post-merge Fable
  // review found the shipped code still used `.name` — fixed for real below).
  it('a genuinely unknown incident id is refused by append/read/head, over the wire (SC-004)', async () => {
    const scope: ContextScope = { tenantId: orgA.id, incidentId: randomUUID() };
    await expect(driver.read(scope)).rejects.toBeInstanceOf(ContextDriverNotFoundError);
    await expect(driver.head(scope)).rejects.toBeInstanceOf(ContextDriverNotFoundError);
    await expect(driver.append(scope, { type: 'edge.finding', payload: { text: 'x' } }, randomUUID())).rejects.toBeInstanceOf(ContextDriverNotFoundError);
  }, 30_000);

  it('a stale conditional-append is refused as ContextDriverConflictError, over the wire (spec.md AS3.1)', async () => {
    const incidentId = await openIncident(orgA.slug, tokenA);
    const scope: ContextScope = { tenantId: orgA.id, incidentId };
    // `openIncident` (the trigger gateway) already appends an opening event
    // to a fresh incident, so `nextSeq` is NOT necessarily 0 here — the
    // driver's own documented contract (driver.ts) is that a correct
    // expectedSeq is `head(scope).seq + 1` at call time, never a hardcoded
    // guess. Deriving it for real is what makes the SECOND append's `0`
    // genuinely stale, rather than accidentally stale-on-the-first-call.
    const nextSeq = (await driver.head(scope)).seq + 1;
    await driver.append(scope, { type: 'edge.finding', payload: { text: 'first' } }, randomUUID(), nextSeq);
    await expect(
      driver.append(scope, { type: 'edge.finding', payload: { text: 'stale' } }, randomUUID(), nextSeq),
    ).rejects.toBeInstanceOf(ContextDriverConflictError);
  }, 30_000);

  it('capabilities() reports the SAME shape as the in-process driver — the wire form changes nothing about them', () => {
    expect(driver.capabilities()).toEqual({ logConditionalAppend: true, presence: true, nativeTenantIsolation: true });
  });

  it('the server process being killed mid-session produces ContextDriverUnavailableError, distinguishable from the two conditions above (spec.md AS3.3, Edge Cases)', async () => {
    const shortLived = await CxiGrpcServerProcess.start();
    const shortLivedDriver = await GrpcContextDriver.connect(shortLived.endpoint);
    await shortLived.stop();

    const incidentId = await openIncident(orgA.slug, tokenA);
    const scope: ContextScope = { tenantId: orgA.id, incidentId };
    await expect(shortLivedDriver.read(scope)).rejects.toBeInstanceOf(ContextDriverUnavailableError);
    shortLivedDriver.onModuleDestroy();
  }, 30_000);

  it('recovers WITHOUT a core-api restart once the server process comes back at the SAME socket path (spec.md Edge Cases: "a transient outage must not require a core-api restart")', async () => {
    // Reuse a fixed socket path across two spawns — mirrors what an operator
    // restarting the real server would do (same CXI_ENDPOINT), rather than a
    // brand-new one, so the client channel genuinely has to recover from a
    // TRANSIENT_FAILURE against a path it already resolved once.
    const socketPath = `/tmp/cxi-grpc-restart-test-${randomUUID()}.sock`;
    const endpoint = `unix://${socketPath}`;

    const firstServer = await CxiGrpcServerProcess.start({}, socketPath);
    const recoveringDriver = await GrpcContextDriver.connect(endpoint);
    const incidentId = await openIncident(orgA.slug, tokenA);
    const scope: ContextScope = { tenantId: orgA.id, incidentId };
    await recoveringDriver.head(scope); // succeeds against the first instance

    await firstServer.stop();
    await expect(recoveringDriver.head(scope)).rejects.toBeInstanceOf(ContextDriverUnavailableError);

    const secondServer = await CxiGrpcServerProcess.start({}, socketPath);
    try {
      // No new GrpcContextDriver constructed — the SAME client channel from
      // before the outage must recover on its own once the endpoint is live
      // again, which is the whole point of this test.
      await expect(recoveringDriver.head(scope)).resolves.toMatchObject({ seq: expect.any(Number) });
    } finally {
      recoveringDriver.onModuleDestroy();
      await secondServer.stop();
    }
  }, 60_000);
});
