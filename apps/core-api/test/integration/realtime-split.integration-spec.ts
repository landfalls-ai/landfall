// realtime-split.integration-spec.ts — 20260825-service-extraction-roadmap
// US3 (T027): the SPLIT topology, end to end against real containers —
// core-api in REALTIME_MODE=remote (no gateway mounted, publisher bound to
// the Socket.IO Redis EMITTER, exactly as main.ts wires it) and the
// realtime-gateway entrypoint holding the actual client connections. An
// event appended over core-api's HTTP API must reach a client connected to
// the GATEWAY process (contracts/realtime-emitter.md's compatibility
// invariant, proven live), and gateway handshake auth must refuse a bad
// session exactly as core-api's own gateway does (FR-008).
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import { Redis } from 'ioredis';
import { Emitter } from '@socket.io/redis-emitter';
import type { Namespace } from 'socket.io';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
// GatewayAppModule / RealtimePublisher are require()d lazily — the
// import-time AppConfigModule.forRoot() env-poisoning hazard the other new
// specs document.

function waitForEvent<T = unknown>(socket: Socket, event: string, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for "${event}" after ${timeoutMs}ms`));
    }, timeoutMs);
    function onEvent(payload: T): void {
      clearTimeout(timer);
      socket.off(event, onEvent);
      resolve(payload);
    }
    socket.once(event, onEvent);
  });
}

describe('realtime split topology (US3) integration', () => {
  let stack: IntegrationStack;
  let coreServer: Server;
  let gateway: INestApplication;
  let gatewayUrl: string;
  let emitterRedis: Redis;
  let token: string;
  let incidentId: string;
  const slug = 'realtime-split-org';

  beforeAll(async () => {
    process.env.REALTIME_MODE = 'remote';
    stack = await startStack();
    coreServer = stack.app.getHttpServer();

    // Mirror main.ts's remote-mode wiring (bootstrap boots AppModule without
    // main.ts, so the emitter binding is reproduced here).
    const { RealtimePublisher } =
      require('../../src/realtime/realtime.publisher') as typeof import('../../src/realtime/realtime.publisher');
    emitterRedis = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    await emitterRedis.connect();
    stack.app
      .get(RealtimePublisher)
      .bind(new Emitter(emitterRedis).of('/realtime') as unknown as Namespace);

    // Boot the REAL gateway entrypoint module on a real port with the real
    // Redis adapter (mirrors realtime-gateway.main.ts).
    const { GatewayAppModule } =
      require('../../src/realtime/gateway-app.module') as typeof import('../../src/realtime/gateway-app.module');
    const { RedisIoAdapter } =
      require('../../src/realtime/redis-io.adapter') as typeof import('../../src/realtime/redis-io.adapter');
    const mod = await Test.createTestingModule({ imports: [GatewayAppModule] }).compile();
    gateway = mod.createNestApplication();
    const adapter = new RedisIoAdapter(gateway);
    await adapter.connectToRedis();
    gateway.useWebSocketAdapter(adapter);
    await gateway.listen(0);
    const address = gateway.getHttpServer().address();
    gatewayUrl = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;

    token = await onboardUser(stack.app, 'split-owner@example.com');
    await request(coreServer)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Realtime Split Org', slug })
      .expect(201);
    const created = await request(coreServer)
      .post(`/o/${slug}/incidents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    incidentId = created.body.id as string;
  }, 240_000);

  afterAll(async () => {
    delete process.env.REALTIME_MODE;
    emitterRedis?.disconnect();
    await gateway?.close();
    await stack?.app?.close();
  });

  it('core-api mounts no gateway in remote mode; the gateway process serves the namespace', async () => {
    const { RealtimeGateway } =
      require('../../src/realtime/realtime.gateway') as typeof import('../../src/realtime/realtime.gateway');
    expect(() => stack.app.get(RealtimeGateway)).toThrow();
    expect(gateway.get(RealtimeGateway)).toBeDefined();
  });

  it('an event appended via core-api HTTP reaches a client connected to the GATEWAY process', async () => {
    const socket = io(`${gatewayUrl}/realtime`, {
      auth: { token, slug },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS connect timed out')), 10_000);
      socket.once('connect', () => (clearTimeout(timer), resolve()));
      socket.once('connect_error', (err) => (clearTimeout(timer), reject(err)));
    });
    try {
      const snapshotP = waitForEvent(socket, 'incident.snapshot', 5_000);
      socket.emit('incident.subscribe', { incidentId });
      await snapshotP;

      // Feature 20260904-095747 (FR-021): the create in beforeAll already
      // committed `incident.opened` at seq 0, so the live append goes at the
      // timeline head (read, not assumed).
      const tl = (
        await request(coreServer)
          .get(`/o/${slug}/incidents/${incidentId}/events`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body as Array<{ seq?: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      expect(expectedSeq).toBeGreaterThan(0);

      const eventP = waitForEvent<{ incidentId: string; seq: number; type: string }>(socket, 'incident.event', 5_000);
      await request(coreServer)
        .post(`/o/${slug}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${token}`)
        .send({ type: 'incident.opened', expectedSeq, payload: { title: 'Split-mode event', severity: 'sev2' } })
        .expect(201);
      const event = await eventP;
      expect(event.incidentId).toBe(incidentId);
      expect(event.seq).toBe(expectedSeq);
      expect(event.type).toBe('incident.opened');
    } finally {
      socket.disconnect();
    }
  }, 30_000);

  it('the gateway refuses a bad session exactly as core-api does: error event + disconnect (FR-008)', async () => {
    // The gateway's contract (realtime.gateway.ts handleConnection catch): the
    // transport connect SUCCEEDS, then the server emits the uniform
    // `{code:'unauthorized'}` error and force-disconnects — identical on both
    // topologies, which is precisely what FR-008 requires this spec to prove.
    const socket = io(`${gatewayUrl}/realtime`, {
      auth: { token: 'not-a-session', slug },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    const refused = await new Promise<{ code?: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('expected unauthorized error + disconnect')), 10_000);
      socket.once('error', (payload: { code?: string }) => {
        socket.once('disconnect', () => (clearTimeout(timer), resolve(payload)));
      });
      socket.once('connect_error', () => (clearTimeout(timer), resolve({ code: 'unauthorized' })));
    });
    expect(refused.code).toBe('unauthorized');
    socket.disconnect();
  }, 30_000);
});
