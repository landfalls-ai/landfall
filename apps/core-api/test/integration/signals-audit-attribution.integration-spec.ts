// signals-audit-attribution.integration-spec.ts — feature 20260823-105523,
// US2 (task T012).
//
// spec.md User Story 2's own Independent Test: run one human- and one
// agent-initiated proxied query, then pull the incident's access log
// INDEPENDENTLY of any other feature and confirm every entry names both
// identities. Also exercises the audit-read extension (T014/T015/T016) that
// makes this possible at all — the pre-existing `GET /o/:slug/audit`
// dropped `metadata` entirely and had no `incidentId`/`actorType` filter,
// so User Story 2 was unsatisfiable through it before this feature.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

interface AuditEntry {
  actorType: string;
  actorId: string;
  action: string;
  outcome: string;
  metadata?: Record<string, unknown>;
}

describe('signals proxy — audit attribution (feature 20260823-105523, US2)', () => {
  jest.setTimeout(180_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let ownerSub: string;
  const slug = 'signals-audit-attr-org';
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'signals-audit-attr-owner@example.com');
    const org = await request(server)
      .post('/onboarding/organizations')
      .set(auth(ownerToken))
      .send({ name: 'Signals Audit Attr Org', slug })
      .expect(201);
    ownerSub = org.body.ownerUserId as string;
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

  const edgeBase = () => `/o/${slug}/incidents/${incidentId}/edge`;
  const invokeUrl = () => `/o/${slug}/incidents/${incidentId}/plugins/loki/invoke`;

  it('attributes a human-driven call and an agent-driven call distinctly, and both are queryable by incident/actorType', async () => {
    // 1. Human-driven: the owner calls invoke directly (no edge scope).
    await request(server)
      .post(invokeUrl())
      .set(auth(ownerToken))
      .send({ operation: 'queryRange', params: { query: '{app="core-api"}' } })
      .expect((res) => expect(res.status).not.toBe(403));

    // 2. Agent-driven: a non-guest edge investigator joins and calls invoke.
    const link = await request(server).post(`${edgeBase()}/share-link`).set(auth(ownerToken)).send({}).expect(201);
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
      .post(`${edgeBase()}/join`)
      .set(auth(edgeToken))
      .send({ edgeAgentLabel: 'Claude Code' })
      .expect(201);
    const agentInstanceId = joined.body.agentInstanceId as string;
    await request(server)
      .post(invokeUrl())
      .set(auth(edgeToken))
      .send({ operation: 'queryRange', params: { query: '{app="core-api"}' }, agentInstanceId })
      .expect((res) => expect(res.status).not.toBe(403));

    // 3. Pull the incident's access log, independently.
    const all = (
      await request(server)
        .get(`/o/${slug}/audit`)
        .query({ incidentId })
        .set(auth(ownerToken))
        .expect(200)
    ).body as AuditEntry[];
    const signalInvokes = all.filter((e) => e.action === 'signal.invoke');
    expect(signalInvokes.length).toBeGreaterThanOrEqual(2);

    const humanEntry = signalInvokes.find((e) => e.actorType === 'human');
    expect(humanEntry).toBeDefined();
    expect(humanEntry!.actorId).toBe(ownerSub);
    expect(humanEntry!.metadata).toMatchObject({ source: 'loki', operation: 'queryRange', incidentId });
    // A human-driven call carries no agent identity.
    expect(humanEntry!.metadata!.agentInstanceId).toBeUndefined();

    const agentEntry = signalInvokes.find((e) => e.actorType === 'agent');
    expect(agentEntry).toBeDefined();
    expect(agentEntry!.actorId).toBe(agentInstanceId);
    // The blended identity: BOTH the acting agent (actorId) and the
    // authorizing human (metadata.humanActorId) are recoverable from one row.
    expect(agentEntry!.metadata).toMatchObject({
      source: 'loki',
      operation: 'queryRange',
      incidentId,
      humanActorId: ownerSub,
      agentInstanceId,
    });

    // 4. Filter to agent-initiated calls only.
    const agentOnly = (
      await request(server)
        .get(`/o/${slug}/audit`)
        .query({ incidentId, actorType: 'agent' })
        .set(auth(ownerToken))
        .expect(200)
    ).body as AuditEntry[];
    expect(agentOnly.every((e) => e.actorType === 'agent')).toBe(true);
    expect(agentOnly.some((e) => e.actorId === agentInstanceId)).toBe(true);
  }, 60_000);
});
