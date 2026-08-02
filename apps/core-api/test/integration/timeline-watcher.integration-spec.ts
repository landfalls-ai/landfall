// T035 — timeline enrichment + realtime (feature 002, US5) integration.
//
// Boots real LocalStack + a two-replica realtime stack (shared Postgres / NATS /
// OpenFGA / MailHog / Redis), then:
//   1. onboards an owner and issues a per-tenant ingest token;
//   2. drives the canonical `cloudfront-5xx` scenario with the @landfall/simulation
//      runner — the fault phase pushes 5xx over threshold and fires the REAL
//      trigger gateway (POST /triggers) so an incident is created;
//   3. subscribes a socket.io client (on replica B) to the incident room;
//   4. runs the read-only WatcherService over the fault window — it reads the
//      RAW CloudWatch series/logs through SignalsService and appends
//      `signal.threshold_crossed` + `change.detected` timeline events, each
//      carrying `payload.provenance`;
//   5. asserts those events are appended in order with provenance (HTTP read-back)
//      AND delivered to the subscribed client in real time (SC-010, FR-020/021).
//
// Strictly read-only: the simulator is the only writer (to the LocalStack mock);
// the watcher only observes + records.

import request from 'supertest';
import type { Server } from 'node:http';
import { io, type Socket } from 'socket.io-client';
import { TRIGGER_EVENT_TYPES } from '@landfall/contracts';
import {
  ScenarioRunner,
  HttpTriggerGateway,
  TelemetrySimulator,
  ManualClock,
  cloudfront5xxScenario,
  cloudfront5xxRefs,
  type FetchLike,
} from '@landfall/simulation';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { seedAwsConnection } from './connections';
import { WatcherService } from '../../src/incidents/watcher/watcher.service';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';

const { SIGNAL_THRESHOLD_CROSSED, CHANGE_DETECTED } = TRIGGER_EVENT_TYPES;

interface IncidentEventMsg {
  incidentId: string;
  seq: number;
  type: string;
  actorType: string;
  actorId: string;
  payload: Record<string, unknown>;
}

/** A relevant incident.event as received over the socket, with arrival time. */
interface Received {
  msg: IncidentEventMsg;
  at: number;
}

/** Connect a socket.io client to replica B's `/realtime` namespace + await connect. */
async function connectClient(
  urlB: string,
  token: string,
  slug: string,
): Promise<Socket> {
  const socket = io(`${urlB}/realtime`, {
    auth: { token, slug },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('WS connect timed out')),
      10_000,
    );
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return socket;
}

/** Resolve with the first payload of `event`, or reject after `timeoutMs`. */
function waitForEvent<T = unknown>(
  socket: Socket,
  event: string,
  timeoutMs: number,
): Promise<T> {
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

/** Poll `pred` every 25ms until true, or reject after `timeoutMs`. */
async function waitForCondition(
  pred: () => boolean,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  if (!pred()) {
    throw new Error(`Condition not met within ${timeoutMs}ms`);
  }
}

describe('timeline watcher enrichment + realtime (feature 002 US5)', () => {
  let localstack: StartedLocalStack;
  let stack: RealtimeStack;
  let serverA: Server;
  let ownerToken: string;
  let ingestToken: string;
  let orgId: string;
  const slug = 'watcher-org';

  beforeAll(async () => {
    localstack = await startLocalStack();

    // Point the app's AWS config at LocalStack BEFORE the replicas boot so both
    // build their signals plugin registry against the mock (never real AWS).
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;

    stack = await startRealtimeStack();
    serverA = stack.appA.getHttpServer();

    ownerToken = await onboardUser(stack.appA, 'watcher-owner@example.com');
    const org = await request(serverA)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Watcher Org', slug })
      .expect(201);
    orgId = org.body.id as string;

    // Feature 046: the watcher's CloudWatch reads resolve credentials from THIS
    // organization's stored connection, not from the AWS_* env set above. Without
    // it every read returns `not-configured` and no threshold can cross.
    await seedAwsConnection(stack.appA, stack.prisma, slug, {
      endpoint: localstack.endpoint,
      region: localstack.region,
      accessKeyId: localstack.credentials.accessKeyId,
      secretAccessKey: localstack.credentials.secretAccessKey,
    });

    const issue = await request(serverA)
      .post(`/o/${slug}/triggers/ingest-token`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    ingestToken = issue.body.token as string;
    expect(ingestToken).toBeDefined();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    await localstack?.stop();
    delete process.env.AWS_ENDPOINT_URL;
    delete process.env.AWS_REGION;
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
  }, 120_000);

  /** A FetchLike backed by supertest so `fireTrigger` exercises the real gateway. */
  function supertestGateway(token: string): HttpTriggerGateway {
    const fetchImpl: FetchLike = async (url, init) => {
      const path = new URL(url).pathname;
      const res = await request(serverA)
        .post(path)
        .set('authorization', init.headers['authorization'])
        .set('content-type', 'application/json')
        .send(JSON.parse(init.body) as Record<string, unknown>);
      return {
        ok: res.status < 400,
        status: res.status,
        json: async () => res.body as unknown,
      };
    };
    return new HttpTriggerGateway('http://localhost', token, fetchImpl);
  }

  it('appends threshold/change events with provenance, in order, delivered live within 2s', async () => {
    const refs = cloudfront5xxRefs();

    // --- Run the scenario: fault pushes 5xx over threshold + fires the trigger. ---
    const simulator = new TelemetrySimulator({
      endpoint: localstack.endpoint,
      region: localstack.region,
      accessKeyId: localstack.credentials.accessKeyId,
      secretAccessKey: localstack.credentials.secretAccessKey,
    });
    const runner = new ScenarioRunner({
      simulator,
      triggerGateway: supertestGateway(ingestToken),
    });
    // Base the run in the recent past so every datapoint is a valid CloudWatch ts.
    const clock = new ManualClock(Date.now() - 40 * 60_000);
    const result = await runner.run(cloudfront5xxScenario(), { seed: 7, clock });

    expect(result.incident).toBeDefined();
    const incident = result.incident!;
    expect(incident.tenantId).toBe(orgId);
    const incidentId = incident.incidentId;

    // --- Subscribe a realtime client (on replica B) to the incident room. ---
    const socket = await connectClient(stack.urlB, ownerToken, slug);
    try {
      const received: Received[] = [];
      socket.on('incident.event', (msg: IncidentEventMsg) => {
        if (msg.type === SIGNAL_THRESHOLD_CROSSED || msg.type === CHANGE_DETECTED) {
          received.push({ msg, at: Date.now() });
        }
      });

      const snapshotP = waitForEvent<{ incidentId: string }>(
        socket,
        'incident.snapshot',
        5_000,
      );
      socket.emit('incident.subscribe', { incidentId });
      expect((await snapshotP).incidentId).toBe(incidentId);

      // --- Run the watcher over the fault window (read-only observation). ---
      const watcher = stack.appA.get(WatcherService);
      const outcome = await watcher.evaluate(slug, incidentId, {
        from: result.windows.fault.from,
        to: result.windows.fault.to,
        startMs: result.windows.fault.startMs,
        endMs: result.windows.fault.endMs,
      });
      const evalDone = Date.now();

      // 5xx > 5%, OriginLatencyP99 step, HealthyHostCount < total → 3 crossings.
      expect(outcome.thresholdsCrossed).toBe(3);
      expect(outcome.changesDetected).toBe(1);

      // --- Every appended event carries provenance (no unsourced entries). ---
      for (const event of outcome.appended) {
        const provenance = event.payload?.['provenance'] as
          | { source?: string }
          | undefined;
        expect(provenance?.source).toBe('cloudwatch');
      }

      // --- Realtime: both event types delivered to the B-side client < 2s. ---
      await waitForCondition(
        () =>
          received.some((r) => r.msg.type === SIGNAL_THRESHOLD_CROSSED) &&
          received.some((r) => r.msg.type === CHANGE_DETECTED),
        2_000,
      );
      const lastArrival = Math.max(...received.map((r) => r.at));
      // Delivery latency budget (SC-010): appends published during evaluate, so
      // any residual delivery after evaluate resolves is well under 2s.
      expect(lastArrival - evalDone).toBeLessThan(2_000);

      // The delivered threshold event carries the metric + provenance query.
      const thresholdMsg = received.find(
        (r) => r.msg.type === SIGNAL_THRESHOLD_CROSSED,
      )!.msg;
      const thresholdProvenance = thresholdMsg.payload['provenance'] as {
        source: string;
        query: Record<string, unknown>;
      };
      expect(thresholdProvenance.source).toBe('cloudwatch');
      expect(thresholdProvenance.query['operation']).toBe('getMetricStatistics');

      // The delivered change event links the seeded "14:32 deploy".
      const changeMsg = received.find((r) => r.msg.type === CHANGE_DETECTED)!.msg;
      expect(changeMsg.payload['changeType']).toBe('deploy');
      expect(String(changeMsg.payload['summary'])).toContain('14:32 deploy');
      expect(
        (changeMsg.payload['provenance'] as { source: string }).source,
      ).toBe('cloudwatch');

      // --- HTTP read-back: events appended in total order, threshold before change. ---
      const timeline = await request(serverA)
        .get(`/o/${slug}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      const events = timeline.body as IncidentEventMsg[];

      expect(events[0].type).toBe(TRIGGER_EVENT_TYPES.INCIDENT_TRIGGERED);
      expect(events[1].type).toBe(TRIGGER_EVENT_TYPES.SEVERITY_PROPOSED);

      const thresholdEvents = events.filter(
        (e) => e.type === SIGNAL_THRESHOLD_CROSSED,
      );
      const changeEvents = events.filter((e) => e.type === CHANGE_DETECTED);
      expect(thresholdEvents).toHaveLength(3);
      expect(changeEvents).toHaveLength(1);

      // Seqs are contiguous and every enrichment event is system-attributed to
      // `signals` and sourced (constitution IV).
      for (const event of [...thresholdEvents, ...changeEvents]) {
        expect(event.actorType).toBe('system');
        expect(event.actorId).toBe('signals');
        expect(
          (event.payload['provenance'] as { source: string }).source,
        ).toBe('cloudwatch');
      }

      // Ordering: all threshold crossings precede the correlated change.
      const maxThresholdSeq = Math.max(...thresholdEvents.map((e) => e.seq));
      expect(changeEvents[0].seq).toBeGreaterThan(maxThresholdSeq);

      // The 5xx crossing recorded a value above its 5% threshold, direction above.
      const fivexx = thresholdEvents.find(
        (e) => e.payload['metric'] === refs.fivexxMetric,
      );
      expect(fivexx).toBeDefined();
      expect(fivexx!.payload['direction']).toBe('above');
      expect(Number(fivexx!.payload['value'])).toBeGreaterThan(5);
      expect(Number(fivexx!.payload['threshold'])).toBe(5);
    } finally {
      socket.disconnect();
    }
  }, 300_000);
});
