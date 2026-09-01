// signals-proxy-timeline.integration-spec.ts — feature 20260823-105523, US3
// (task T021, FR-008).
//
// A denied proxied call must be visible in the war room's OWN timeline, not
// only in a separate audit log — spec.md is explicit that the audit log
// alone doesn't satisfy this. Proves a guest denial produces one
// `edge.signals.denied` timeline event, reachable through the incident's
// existing timeline read path, independent of any audit query.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface TimelineEvent {
  seq: number;
  type: string;
  actorType: string;
  actorId: string;
  payload: Record<string, unknown>;
}

describe('signals proxy — denial is visible in the timeline (feature 20260823-105523, US3, FR-008)', () => {
  jest.setTimeout(180_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const slug = 'signals-proxy-timeline-org';
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'signals-proxy-timeline-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth(ownerToken))
      .send({ name: 'Signals Proxy Timeline Org', slug })
      .expect(201);
    await request(server).put(`/o/${slug}/guest-join`).set(auth(ownerToken)).send({ guestJoinEnabled: true }).expect(200);
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth(ownerToken))
      .send({ title: 'CloudFront 5xx spike', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  function auth(token: string): { Authorization: string } {
    return { Authorization: `Bearer ${token}` };
  }

  it('a guest denial appends one edge.signals.denied timeline event', async () => {
    const edgeBase = `/o/${slug}/incidents/${incidentId}/edge`;
    const link = await request(server).post(`${edgeBase}/share-link`).set(auth(ownerToken)).send({}).expect(201);
    // ⚠️ THE CODE, NOT A `?ticket=` QUERY PARAM (repaired 2026-09-01, T216).
    // `893d76c9` (on `dev`) moved `shareUrl` to a short opaque `<base>/j/<code>`
    // and redemption to `POST /j/<code>/redeem`. Every spec that still parsed
    // `?ticket=` got `null` and died on `400 ticket required` at the FIRST line
    // of setup. Unnoticed because integration is workflow_dispatch-only.
    // Read through the SHIPPED short-link route rather than reaching into
    // `EdgeShortLinkStore`: the code -> ticket hop is part of what an edge client
    // actually does, and a synthesized ticket would stop covering it.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server)
      .post(`/j/${code}/redeem`)
      .send({ guestDisplayName: 'Timeline Test Guest' })
      .expect(201);
    const guestToken = redeemed.body.token as string;
    const joined = await request(server)
      .post(`${edgeBase}/join`)
      .set(auth(guestToken))
      .send({ edgeAgentLabel: 'guest-agent' })
      .expect(201);
    const agentInstanceId = joined.body.agentInstanceId as string;

    const before = (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth(ownerToken)).expect(200)
    ).body as TimelineEvent[];
    expect(before.some((e) => e.type === 'edge.signals.denied')).toBe(false);

    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/plugins/loki/invoke`)
      .set(auth(guestToken))
      .send({ operation: 'queryRange', params: {}, agentInstanceId })
      .expect(403);

    const after = (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth(ownerToken)).expect(200)
    ).body as TimelineEvent[];
    const denied = after.find((e) => e.type === 'edge.signals.denied');
    expect(denied).toBeDefined();
    expect(denied!.payload).toMatchObject({
      agentInstanceId,
      source: 'loki',
      operation: 'queryRange',
      reason: 'no-live-grant',
    });
  });
});
