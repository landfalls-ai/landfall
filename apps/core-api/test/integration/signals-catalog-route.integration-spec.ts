// signals-catalog-route.integration-spec.ts: 20260906-204144-data-source-sdk,
// User Story 1 (T020; research R4; contracts/platform-api.md).
//
// `GET /o/:slug/incidents/:id/plugins?agentInstanceId=` is the incident-scoped
// catalog a JOINING agent lists before it queries. It sits behind the same
// guards as `POST …/plugins/:source/invoke` and applies the same two
// route-level checks, so the four properties asserted here are the invoke
// route's, transposed:
//   1. an ordinary logged-in member lists the catalog (an array, every entry
//      carrying `kinds`)
//   2. a non-guest edge investigator with a live grant lists it too
//   3. an edge session without a grant (a guest, joined or not; a member edge
//      session that never joined) is refused with 403 AND the refusal is
//      audited as a denied `signal.invoke` row for the incident
//   4. a resolved incident is refused for every caller
//
// Placed under `test/integration/` because `jest.integration.config.ts` only
// matches `<rootDir>/test/integration/**/*.integration-spec.ts`; a spec under
// `src/signals/` would never run.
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

interface CatalogEntry {
  source: string;
  kinds: string[];
  operations: Array<{ operation: string; kind: string }>;
}

describe('signals catalog route: incident-scoped listing for joining agents (20260906-204144-data-source-sdk, US1)', () => {
  jest.setTimeout(180_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const slug = 'signals-catalog-route-org';
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'signals-catalog-route-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth(ownerToken))
      .send({ name: 'Signals Catalog Route Org', slug })
      .expect(201);
    await request(server)
      .put(`/o/${slug}/guest-join`)
      .set(auth(ownerToken))
      .send({ guestJoinEnabled: true })
      .expect(200);
    incidentId = await declareIncident('CloudFront 5xx spike');
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  function auth(token: string): { Authorization: string } {
    return { Authorization: `Bearer ${token}` };
  }

  async function declareIncident(title: string): Promise<string> {
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth(ownerToken))
      .send({ title, entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    return trig.body.incidentId as string;
  }

  const edgeBase = (id: string = incidentId) => `/o/${slug}/incidents/${id}/edge`;
  const catalogUrl = (id: string = incidentId) => `/o/${slug}/incidents/${id}/plugins`;

  /** Mint a share-link ticket and redeem it, optionally as a named guest. */
  async function redeemEdgeToken(id: string, guestDisplayName?: string): Promise<string> {
    const link = await request(server).post(`${edgeBase(id)}/share-link`).set(auth(ownerToken)).send({}).expect(201);
    // The code, not a `?ticket=` query param: `shareUrl` is a short opaque
    // `<base>/j/<code>` and redemption is `POST /j/<code>/redeem`.
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server)
      .post(`/j/${code}/redeem`)
      .send({ ...(guestDisplayName ? { guestDisplayName } : {}) })
      .expect(201);
    return redeemed.body.token as string;
  }

  async function deniedCatalogRows(id: string): Promise<AuditEntry[]> {
    const all = (
      await request(server)
        .get(`/o/${slug}/audit`)
        .query({ incidentId: id })
        .set(auth(ownerToken))
        .expect(200)
    ).body as AuditEntry[];
    return all.filter(
      (e) =>
        e.action === 'signal.invoke' &&
        e.outcome === 'denied' &&
        e.metadata?.['source'] === '*' &&
        e.metadata?.['operation'] === 'catalog',
    );
  }

  async function postEventAs(asToken: string, id: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth(ownerToken)).expect(200))
        .body as Array<{ seq?: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${id}/events`)
        .set(auth(asToken))
        .send({ type, expectedSeq, payload });
      if (res.status === 201) return;
      if (res.status !== 409) throw new Error(`postEvent(${type}) -> ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  it('lets an ordinary logged-in member list the incident-scoped catalog', async () => {
    const res = await request(server).get(catalogUrl()).set(auth(ownerToken)).expect(200);
    const plugins = res.body as CatalogEntry[];
    // The bare array (contracts/platform-api.md), never the `{ plugins }`
    // envelope the human route uses. This organization has nothing connected,
    // so the list may be empty; every entry present carries `kinds` derived
    // from its descriptors.
    expect(Array.isArray(plugins)).toBe(true);
    for (const entry of plugins) {
      expect(typeof entry.source).toBe('string');
      expect(Array.isArray(entry.kinds)).toBe(true);
      for (const op of entry.operations) expect(entry.kinds).toContain(op.kind);
    }
  });

  it('lets a non-guest edge investigator with a live grant list it', async () => {
    const memberEdgeToken = await redeemEdgeToken(incidentId); // no guestDisplayName => kind: 'member'
    const joined = await request(server)
      .post(`${edgeBase()}/join`)
      .set(auth(memberEdgeToken))
      .send({ edgeAgentLabel: 'my-coding-agent' })
      .expect(201);
    expect(joined.body.kind).toBe('member');
    const res = await request(server)
      .get(catalogUrl())
      .query({ agentInstanceId: joined.body.agentInstanceId as string })
      .set(auth(memberEdgeToken))
      .expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('refuses a member edge session that never joined (no instance id, no grant), and audits it', async () => {
    const before = (await deniedCatalogRows(incidentId)).length;
    const memberEdgeToken = await redeemEdgeToken(incidentId);
    await request(server).get(catalogUrl()).set(auth(memberEdgeToken)).expect(403);
    const rows = await deniedCatalogRows(incidentId);
    expect(rows.length).toBe(before + 1);
    // A human-actor row (no instance id was offered): the human is the actor.
    expect(
      rows.some(
        (r) => r.actorType === 'human' && r.metadata?.['reason'] === 'no-live-grant' && r.metadata?.['agentInstanceId'] === undefined,
      ),
    ).toBe(true);
  });

  it('refuses a guest edge session even after it joins (join mints no grant for a guest), and audits it', async () => {
    const before = (await deniedCatalogRows(incidentId)).length;
    const guestToken = await redeemEdgeToken(incidentId, 'Curious Guest');
    const joined = await request(server)
      .post(`${edgeBase()}/join`)
      .set(auth(guestToken))
      .send({ edgeAgentLabel: 'guest-agent' })
      .expect(201);
    expect(joined.body.kind).toBe('guest');
    const agentInstanceId = joined.body.agentInstanceId as string;
    await request(server).get(catalogUrl()).query({ agentInstanceId }).set(auth(guestToken)).expect(403);
    const rows = await deniedCatalogRows(incidentId);
    expect(rows.length).toBe(before + 1);
    // The blended identity survives on the denial too: the acting instance is
    // the actor and the reason is recorded, exactly like a denied invoke.
    const mine = rows.find((r) => r.metadata?.['agentInstanceId'] === agentInstanceId);
    expect(mine).toBeDefined();
    expect(mine).toMatchObject({
      actorType: 'agent',
      actorId: agentInstanceId,
      metadata: expect.objectContaining({ reason: 'no-live-grant', agentInstanceId, incidentId }),
    });
  });

  it('refuses a guessed instance id on an edge session (fails closed, no 500)', async () => {
    const memberEdgeToken = await redeemEdgeToken(incidentId);
    await request(server)
      .get(catalogUrl())
      .query({ agentInstanceId: 'never-joined-instance' })
      .set(auth(memberEdgeToken))
      .expect(403);
  });

  it('refuses a resolved incident for every caller, including a member with a previously live grant', async () => {
    const resolvedId = await declareIncident('Resolved before listing');
    const memberEdgeToken = await redeemEdgeToken(resolvedId);
    const joined = await request(server)
      .post(`${edgeBase(resolvedId)}/join`)
      .set(auth(memberEdgeToken))
      .send({ edgeAgentLabel: 'my-coding-agent' })
      .expect(201);
    const agentInstanceId = joined.body.agentInstanceId as string;
    // Live grant, open incident: listed.
    await request(server).get(catalogUrl(resolvedId)).query({ agentInstanceId }).set(auth(memberEdgeToken)).expect(200);

    await postEventAs(ownerToken, resolvedId, 'status.changed', { status: 'resolved' });

    const reasonsBefore = (await deniedCatalogRows(resolvedId)).map((r) => r.metadata?.['reason']);
    expect(reasonsBefore).toEqual([]);
    // The owner (no edge scope) is refused too: the lifecycle check runs for
    // every caller, not only on the edge branch.
    await request(server).get(catalogUrl(resolvedId)).set(auth(ownerToken)).expect(403);
    await request(server).get(catalogUrl(resolvedId)).query({ agentInstanceId }).set(auth(memberEdgeToken)).expect(403);
    const rows = await deniedCatalogRows(resolvedId);
    // The owner's call is the first to discover the resolved incident, and it
    // synchronously revokes every grant for it (the same sweep `invoke` runs),
    // so the edge session's call that follows is refused one gate earlier, as
    // `no-live-grant`. Both are denials; neither lists anything.
    expect(rows.map((r) => r.metadata?.['reason']).sort()).toEqual(['incident-not-open', 'no-live-grant']);
    expect(rows.find((r) => r.metadata?.['reason'] === 'no-live-grant')?.metadata).toMatchObject({ agentInstanceId });
  });
});
