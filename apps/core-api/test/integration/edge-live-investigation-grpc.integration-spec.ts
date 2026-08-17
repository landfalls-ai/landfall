// edge-live-investigation-grpc.integration-spec.ts — feature 118 (CXI-2)
// US1's own concrete verification (spec.md Acceptance Scenario 1.1,
// quickstart.md step 6): the SAME cross-instance realtime-fan-out property
// edge-live-investigation.integration-spec.ts already proves for two
// in-process core-api replicas, proven once more with the WRITE happening in
// a REAL, SEPARATE gRPC driver server process instead — a process with NO
// Socket.IO server of its own.
//
// This is the specific test that exercises research.md R9 (the B1 fix an
// Opus review found): PostgresContextDriver.append()'s existing post-commit
// realtime broadcast would otherwise silently no-op with no bound Socket.IO
// server in that process. A passing conformance suite (US2,
// cxi-grpc-driver-conformance.integration-spec.ts) would NOT catch this —
// that suite makes no realtime assertions at all.
//
// Deliberately simpler than edge-live-investigation.integration-spec.ts's own
// two-MCP-bridge scenario: this feature's claim is about the DRIVER's
// out-of-process realtime fan-out, not the edge-agent tool surface (already
// proven elsewhere), so the write here goes straight through a
// GrpcContextDriver client — the same shape
// postgres-context-driver-conformance.integration-spec.ts already uses for
// the in-process driver.
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import { CxiGrpcServerProcess } from './cxi-grpc-server-process';
import { GrpcContextDriver } from '../../src/edge/grpc-context-driver';

describe('edge live investigation over the CXI-2 gRPC driver (feature 118) — cross-process realtime fan-out', () => {
  jest.setTimeout(180_000);

  let stack: RealtimeStack;
  let grpcServer: CxiGrpcServerProcess | undefined;
  let grpcClient: GrpcContextDriver | undefined;
  let mainWindow: Socket | undefined;
  let token: string;
  let orgId: string;
  let incidentId: string;
  const slug = `live-edge-grpc-org-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    stack = await startRealtimeStack();

    token = await onboardUser(stack.appA, 'edge-live-grpc-owner@example.com');
    const orgRes = await request(stack.appA.getHttpServer())
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Live Edge gRPC Org', slug })
      .expect(201);
    orgId = orgRes.body.id as string;

    const trig = await request(stack.appA.getHttpServer())
      .post(`/o/${slug}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'CloudFront 5xx spike (gRPC driver gate)', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;

    // A real, separate OS process — the CXI-2 driver server — pointed at the
    // SAME Postgres + Redis startRealtimeStack() already set on process.env.
    grpcServer = await CxiGrpcServerProcess.start();
  }, 180_000);

  afterAll(async () => {
    mainWindow?.disconnect();
    grpcClient?.onModuleDestroy(); // closes the gRPC channel — not DI-managed here
    await grpcServer?.stop();
    await stack?.stop();
  });

  it('a write committed by the gRPC driver SERVER PROCESS reaches a real core-api replica\'s Socket.IO subscriber', async () => {
    // ---- the "main incident window": a realtime subscriber on replica B -----
    const received: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    mainWindow = io(`${stack.urlB}/realtime`, {
      transports: ['websocket'],
      auth: { token, slug },
    });
    const snapshot = new Promise<void>((resolveSnap, rejectSnap) => {
      const t = setTimeout(() => rejectSnap(new Error('no incident.snapshot within 15s')), 15_000);
      mainWindow!.on('incident.snapshot', () => {
        clearTimeout(t);
        resolveSnap();
      });
      mainWindow!.on('error', (e: unknown) => {
        clearTimeout(t);
        rejectSnap(new Error(`realtime error: ${JSON.stringify(e)}`));
      });
    });
    mainWindow.on('incident.event', (evt: { type: string; payload?: Record<string, unknown> }) => {
      received.push(evt);
    });
    mainWindow.on('connect', () => mainWindow!.emit('incident.subscribe', { incidentId }));
    await snapshot;

    // ---- the write: a GrpcContextDriver client talking to the REAL spawned
    // server process — never through appA/appB's own in-process driver.
    grpcClient = await GrpcContextDriver.connect(grpcServer!.endpoint);
    const findingText = `origin pool unhealthy — via gRPC driver ${randomUUID()}`;
    await grpcClient.append(
      { tenantId: orgId, incidentId },
      { type: 'edge.finding', actorType: 'human', payload: { text: findingText } },
      randomUUID(),
    );

    // The write happened inside a process with NO Socket.IO server of its
    // own — this only reaches the main window if research.md R9's Redis-
    // Emitter binding genuinely works.
    await waitFor(
      () => received.some((e) => e.type === 'edge.finding' && (e.payload as { text?: unknown } | undefined)?.text === findingText),
      20_000,
      () => `main window saw: ${JSON.stringify(received.map((e) => e.type))}`,
    );
  });

  it('the SAME write is visible reading back through the ordinary in-process driver (appA) — one shared timeline, not two', async () => {
    const eventsRes = await request(stack.appA.getHttpServer())
      .get(`/o/${slug}/incidents/${incidentId}/events`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const types = (eventsRes.body as Array<{ type: string }>).map((e) => e.type);
    expect(types).toContain('edge.finding');
  });
});

async function waitFor(predicate: () => boolean, timeoutMs: number, describe: () => string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`condition not met within ${timeoutMs}ms — ${describe()}`);
}
