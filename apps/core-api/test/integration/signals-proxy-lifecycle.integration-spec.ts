// signals-proxy-lifecycle.integration-spec.ts — feature 20260823-105523, US3
// (tasks T018-T020).
//
// spec.md User Story 3's own Independent Test: make proxied calls, resolve
// the incident (or leave the war room), confirm a further call is rejected.
// Property T019 specifically proves the PRIMARY enforcement layer
// (`SignalsController`'s own per-request `isIncidentOpen` check,
// `research.md` D5) rather than the NATS defense-in-depth listener — the
// very next HTTP request after resolving already denies, with no wait for
// the listener to have processed anything.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('signals proxy — lifecycle revocation (feature 20260823-105523, US3)', () => {
  jest.setTimeout(180_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const slug = 'signals-proxy-lifecycle-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'signals-proxy-lifecycle-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth(ownerToken))
      .send({ name: 'Signals Proxy Lifecycle Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  function auth(token: string): { Authorization: string } {
    return { Authorization: `Bearer ${token}` };
  }

  async function openIncident(title: string): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth(ownerToken))
      .send({ title, entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }

  async function joinEdge(incidentId: string): Promise<{ edgeToken: string; agentInstanceId: string }> {
    const base = `/o/${slug}/incidents/${incidentId}/edge`;
    const link = await request(server).post(`${base}/share-link`).set(auth(ownerToken)).send({}).expect(201);
    // ⚠️ THE CODE, NOT A `?ticket=` QUERY PARAM (repaired 2026-09-01, T216).
    // `893d76c9` (on `dev`) moved `shareUrl` to a short opaque `<base>/j/<code>`
    // and redemption to `POST /j/<code>/redeem`. Every spec that still parsed
    // `?ticket=` got `null` and died on `400 ticket required` at the FIRST line
    // of setup. Unnoticed because integration is workflow_dispatch-only.
    // Read through the SHIPPED short-link route rather than reaching into
    // `EdgeShortLinkStore`: the code -> ticket hop is part of what an edge client
    // actually does, and a synthesized ticket would stop covering it.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server).post(`/j/${code}/redeem`).send({}).expect(201);
    const edgeToken = redeemed.body.token as string;
    const joined = await request(server)
      .post(`${base}/join`)
      .set(auth(edgeToken))
      .send({ edgeAgentLabel: 'lifecycle-agent' })
      .expect(201);
    return { edgeToken, agentInstanceId: joined.body.agentInstanceId as string };
  }

  function invoke(incidentId: string, token: string, agentInstanceId?: string) {
    return request(server)
      .post(`/o/${slug}/incidents/${incidentId}/plugins/loki/invoke`)
      .set(auth(token))
      .send({
        operation: 'queryRange',
        params: { query: '{app="core-api"}' },
        ...(agentInstanceId ? { agentInstanceId } : {}),
      });
  }

  /** `status.changed` is a human-only event type — posted with the owner's
   * own full session, retrying on the optimistic-concurrency seq exactly
   * like `edge-context-frame.integration-spec.ts`'s own `postEvent` helper. */
  async function setStatus(incidentId: string, status: string): Promise<void> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const tl = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth(ownerToken)).expect(200))
        .body as Array<{ seq: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/events`)
        .set(auth(ownerToken))
        .send({ type: 'status.changed', expectedSeq, payload: { status } });
      if (res.status === 201) return;
      if (res.status !== 409) throw new Error(`setStatus(${status}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`setStatus(${status}): could not append after retries`);
  }

  it('T018 — revokes access when the investigator leaves, even though the incident is still open', async () => {
    const incidentId = await openIncident('T018 leave revokes');
    const { edgeToken, agentInstanceId } = await joinEdge(incidentId);

    const before = await invoke(incidentId, edgeToken, agentInstanceId);
    expect(before.status).not.toBe(403);

    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/edge/leave`)
      .set(auth(edgeToken))
      .send({ agentInstanceId })
      .expect(202);

    const after = await invoke(incidentId, edgeToken, agentInstanceId);
    expect(after.status).toBe(403);
  });

  it('T019 — denies the very next call after resolution (primary, per-request enforcement)', async () => {
    const incidentId = await openIncident('T019 resolve denies immediately');
    const { edgeToken, agentInstanceId } = await joinEdge(incidentId);

    const before = await invoke(incidentId, edgeToken, agentInstanceId);
    expect(before.status).not.toBe(403);

    await setStatus(incidentId, 'resolved');

    // No wait, no sleep — if this passes, the per-request isIncidentOpen
    // check is doing the work, not the NATS listener (which may not even
    // have processed the event yet at this point in real time).
    const after = await invoke(incidentId, edgeToken, agentInstanceId);
    expect(after.status).toBe(403);
  });

  it('T020 — a reopened incident gets a fresh access window, nothing from the resolved period is revived', async () => {
    const incidentId = await openIncident('T020 reopen is a fresh window');
    const { edgeToken: firstEdgeToken, agentInstanceId: firstAgentInstanceId } = await joinEdge(incidentId);
    expect((await invoke(incidentId, firstEdgeToken, firstAgentInstanceId)).status).not.toBe(403);

    await setStatus(incidentId, 'resolved');
    expect((await invoke(incidentId, firstEdgeToken, firstAgentInstanceId)).status).toBe(403);

    await setStatus(incidentId, 'triggered');
    // The FIRST session's grant is not revived by reopening alone.
    expect((await invoke(incidentId, firstEdgeToken, firstAgentInstanceId)).status).toBe(403);

    // A fresh join, after reopening, gets a genuinely new, live grant.
    const { edgeToken: secondEdgeToken, agentInstanceId: secondAgentInstanceId } = await joinEdge(incidentId);
    expect(secondAgentInstanceId).not.toBe(firstAgentInstanceId);
    expect((await invoke(incidentId, secondEdgeToken, secondAgentInstanceId)).status).not.toBe(403);
  });
});
