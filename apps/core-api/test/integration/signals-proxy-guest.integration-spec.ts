// signals-proxy-guest.integration-spec.ts — feature 20260823-105523, US1
// (tasks T006-T008).
//
// THE REGRESSION TEST for the gap the senior design review found:
// `PoliciesGuard`'s edge-session short-circuit matches
// `SignalsController.invoke`'s `:id` param and skipped the OpenFGA `member`
// check entirely, so a war-room GUEST (no organization membership at all)
// could call `POST /o/:slug/incidents/:id/plugins/:source/invoke` and read
// anything the org had connected. `invoke` now requires a live
// `SignalsProxyGrant` for any edge-session caller — guests never get one
// minted (`EdgeService.join` skips minting for `kind === 'guest'`) — so the
// SAME request that used to succeed is now denied.
//
// Three properties (spec.md User Story 1, Independent Test):
//   1. a guest edge session is denied (the fix)
//   2. a non-guest edge investigator with a live grant is unaffected
//   3. an ordinary logged-in member (no edge scope at all) is unaffected —
//      the new checks only apply on the edge branch
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('signals proxy — edge/guest grant enforcement (feature 20260823-105523, US1)', () => {
  jest.setTimeout(180_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const slug = 'signals-proxy-guest-org';
  let incidentId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'signals-proxy-guest-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth(ownerToken))
      .send({ name: 'Signals Proxy Guest Org', slug })
      .expect(201);
    await request(server)
      .put(`/o/${slug}/guest-join`)
      .set(auth(ownerToken))
      .send({ guestJoinEnabled: true })
      .expect(200);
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
  const invokeBody = (agentInstanceId?: string) => ({
    operation: 'queryRange',
    params: { query: '{app="core-api"}' },
    ...(agentInstanceId ? { agentInstanceId } : {}),
  });

  /** Mint a share-link ticket and redeem it, optionally as a named guest. */
  async function redeemEdgeToken(guestDisplayName?: string): Promise<string> {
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
    const redeemed = await request(server)
      .post(`/j/${code}/redeem`)
      .send({ ...(guestDisplayName ? { guestDisplayName } : {}) })
      .expect(201);
    return redeemed.body.token as string;
  }

  it('denies a guest edge session — no SignalsProxyGrant was ever minted for it', async () => {
    const guestToken = await redeemEdgeToken('Curious Guest');
    // The guest never calls `join` at all here — the point is that even the
    // narrowest possible attempt (no join, no grant, straight to invoke) is
    // refused, which is also true of a guest who DID join (join skips minting
    // for guests, so isLive() is false either way).
    await request(server)
      .post(invokeUrl())
      .set(auth(guestToken))
      .send(invokeBody('never-joined-instance'))
      .expect(403);
  });

  it('denies a guest edge session even after it joins (join mints no grant for a guest)', async () => {
    const guestToken = await redeemEdgeToken('Another Guest');
    const joined = await request(server)
      .post(`${edgeBase()}/join`)
      .set(auth(guestToken))
      .send({ edgeAgentLabel: 'guest-agent' })
      .expect(201);
    expect(joined.body.kind).toBe('guest');
    await request(server)
      .post(invokeUrl())
      .set(auth(guestToken))
      .send(invokeBody(joined.body.agentInstanceId as string))
      .expect(403);
  });

  it('allows a non-guest edge investigator with a live grant past the new check', async () => {
    const memberEdgeToken = await redeemEdgeToken(); // no guestDisplayName ⇒ kind: 'member'
    const joined = await request(server)
      .post(`${edgeBase()}/join`)
      .set(auth(memberEdgeToken))
      .send({ edgeAgentLabel: 'my-coding-agent' })
      .expect(201);
    expect(joined.body.kind).toBe('member');
    const res = await request(server)
      .post(invokeUrl())
      .set(auth(memberEdgeToken))
      .send(invokeBody(joined.body.agentInstanceId as string));
    // Not blocked by the new grant check (this org has no Loki connection
    // configured, so the registry itself degrades gracefully — a `RawResult`
    // with `partial: true`, never a 403).
    expect(res.status).not.toBe(403);
    expect(res.body).toMatchObject({ source: 'loki', partial: true });
  });

  it('leaves an ordinary logged-in member (no edge scope) unaffected', async () => {
    const res = await request(server).post(invokeUrl()).set(auth(ownerToken)).send(invokeBody());
    expect(res.status).not.toBe(403);
    expect(res.body).toMatchObject({ source: 'loki', partial: true });
  });
});
