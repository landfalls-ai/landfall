// edge-session-privilege.integration-spec.ts — THE REGRESSION BATTERY for the
// authorization bypass a redeemed war-room share ticket used to carry.
//
// `PoliciesGuard` short-circuits an incident-scoped edge/guest session to `true`
// on any route bound to its own incident (feature 024, so guests and edge agents
// can chat/contribute without an OpenFGA tuple). It used to do that for ANY
// declared relation, and `SessionAuthGuard` sets `request.user.edge` for EVERY
// redeemed ticket — which is exactly what the "share with an agent" flow mints
// and then pastes into a coding agent's configuration on somebody's laptop.
//
// Four routes relied on that guard alone and were therefore reachable by a
// stranger who had done nothing but redeem a share link:
//
//   PUT  …/edge/guardrails                    replace the ORG-WIDE rule set —
//                                             i.e. disable guardrail enforcement
//                                             everywhere, silently
//   GET  …/edge/guardrails                    read that whole policy
//   POST …/oncall/chat-bridge                 bind a customer Slack workspace
//   POST …/oncall/chat-bridge/approval        grant its STANDING approval, after
//                                             which `ChannelMirrorService`
//                                             auto-posts room entries into that
//                                             real channel with no human ever
//                                             approving one (Principle V)
//
// Every request below is made AS the under-privileged identity — a real ticket
// redeemed through the real `/j/<code>/redeem` route, carried in a real
// `Authorization: Bearer` header — because a unit test of the check in isolation
// would not have caught any of this: the checks did not exist, and the guard
// looked like it was doing the work.
//
// Modelled on `signals-proxy-guest.integration-spec.ts`, which is the same bug
// class on the signals proxy and settled the same question the same way.
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('edge sessions cannot escalate past the war-room surface', () => {
  jest.setTimeout(180_000);

  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  const slug = 'edge-privilege-org';
  let incidentId: string;

  /** A real rule set, saved by the owner over an ordinary session, that every
   * attempted escalation below must fail to change. */
  const RULES = {
    enabled: true,
    version: 3,
    asOf: '2026-08-31T12:00:00.000Z',
    rules: [
      {
        ruleId: 'prod-write-during-incident',
        classification: 'infra-mutate',
        action: 'refuse',
        reason: 'Writes to production infrastructure are refused during an incident.',
      },
    ],
  };

  /** The rule set an attacker would post: enforcement on paper, nothing in it. */
  const EMPTY_RULES = {
    enabled: true,
    version: 4,
    asOf: '2026-08-31T13:00:00.000Z',
    rules: [],
  };

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    ownerToken = await onboardUser(stack.app, 'edge-privilege-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth(ownerToken))
      .send({ name: 'Edge Privilege Org', slug })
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

    // The owner establishes the org's real guardrail policy over an ordinary
    // (non-edge) session — the admin path, which must keep working.
    await request(server)
      .put(`${edgeBase()}/guardrails`)
      .set(auth(ownerToken))
      .send(RULES)
      .expect(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  function auth(token: string): { Authorization: string } {
    return { Authorization: `Bearer ${token}` };
  }

  const edgeBase = () => `/o/${slug}/incidents/${incidentId}/edge`;
  const bridgeBase = () => `/o/${slug}/incidents/${incidentId}/oncall/chat-bridge`;

  /**
   * Mint a share-link ticket and redeem it, optionally as a named guest.
   *
   * Read through the SHIPPED short-link route rather than reaching into
   * `EdgeShortLinkStore`: the code → ticket hop is part of what a real edge
   * client does, and a synthesized ticket would stop covering it.
   */
  async function redeemEdgeToken(guestDisplayName?: string): Promise<string> {
    const link = await request(server)
      .post(`${edgeBase()}/share-link`)
      .set(auth(ownerToken))
      .send({})
      .expect(201);
    const code = (link.body.shareUrl as string).split('/j/')[1];
    const redeemed = await request(server)
      .post(`/j/${code}/redeem`)
      .send({ ...(guestDisplayName ? { guestDisplayName } : {}) })
      .expect(201);
    return redeemed.body.token as string;
  }

  /** Redeem as a non-guest and `join`, which is what mints the live
   * `SignalsProxyGrant` (`EdgeService.join` skips minting for a guest). */
  async function joinedEdgeSession(): Promise<{ token: string; agentInstanceId: string }> {
    const token = await redeemEdgeToken();
    const joined = await request(server)
      .post(`${edgeBase()}/join`)
      .set(auth(token))
      .send({ edgeAgentLabel: 'my-coding-agent' })
      .expect(201);
    expect(joined.body.kind).toBe('member');
    return { token, agentInstanceId: joined.body.agentInstanceId as string };
  }

  /** What the organization's policy actually is right now, read as the owner. */
  async function storedRules(): Promise<unknown> {
    const res = await request(server)
      .get(`${edgeBase()}/guardrails`)
      .set(auth(ownerToken))
      .expect(200);
    return res.body;
  }

  describe('the guardrail rule set', () => {
    it('THE BYPASS: a guest cannot replace the org-wide rule set with an empty one', async () => {
      const guestToken = await redeemEdgeToken('Curious Guest');
      await request(server)
        .put(`${edgeBase()}/guardrails`)
        .set(auth(guestToken))
        .send(EMPTY_RULES)
        .expect(403);
      // ⚠️ AND THE POLICY IS UNCHANGED. A 403 that still wrote would be the same
      // outage with a tidier status code.
      expect(await storedRules()).toMatchObject({ version: 3, rules: [{ ruleId: 'prod-write-during-incident' }] });
    });

    it('a guest cannot READ the org-wide rule set either', async () => {
      const guestToken = await redeemEdgeToken('Another Guest');
      await request(server)
        .get(`${edgeBase()}/guardrails`)
        .set(auth(guestToken))
        .expect(403);
    });

    it('a guest that JOINS is still refused — join mints no grant for a guest', async () => {
      const guestToken = await redeemEdgeToken('Joined Guest');
      const joined = await request(server)
        .post(`${edgeBase()}/join`)
        .set(auth(guestToken))
        .send({ edgeAgentLabel: 'guest-agent' })
        .expect(201);
      expect(joined.body.kind).toBe('guest');
      await request(server)
        .get(`${edgeBase()}/guardrails`)
        .query({ agentInstanceId: joined.body.agentInstanceId as string })
        .set(auth(guestToken))
        .expect(403);
    });

    it('a real edge investigator with a live grant still reads the rule set', async () => {
      const { token, agentInstanceId } = await joinedEdgeSession();
      const res = await request(server)
        .get(`${edgeBase()}/guardrails`)
        .query({ agentInstanceId })
        .set(auth(token))
        .expect(200);
      expect(res.body).toMatchObject({ version: 3, enabled: true });
    });

    it('…but not without naming the instance the grant was minted for', async () => {
      const { token } = await joinedEdgeSession();
      await request(server).get(`${edgeBase()}/guardrails`).set(auth(token)).expect(403);
      await request(server)
        .get(`${edgeBase()}/guardrails`)
        .query({ agentInstanceId: '0199a0f0-0000-7000-8000-0000000000ff' })
        .set(auth(token))
        .expect(403);
    });

    it('and no edge session WRITES it, live grant or not — that is org-wide policy', async () => {
      const { token, agentInstanceId } = await joinedEdgeSession();
      await request(server)
        .put(`${edgeBase()}/guardrails`)
        .query({ agentInstanceId })
        .set(auth(token))
        .send(EMPTY_RULES)
        .expect(403);
      expect(await storedRules()).toMatchObject({ version: 3 });
    });
  });

  describe('the chat bridge', () => {
    const WORKSPACE = 'T0EDGEPRIV';
    const CHANNEL = 'C0EDGEPRIV';

    it('THE BYPASS: a guest cannot bind an outbound bridge to a customer workspace', async () => {
      const guestToken = await redeemEdgeToken('Bridge Guest');
      await request(server)
        .post(bridgeBase())
        .set(auth(guestToken))
        .send({ workspaceRef: WORKSPACE, channelRef: CHANNEL, inboundVotesEnabled: true })
        .expect(403);
      // Nothing was bound, so there is nothing for a standing approval to
      // attach to either.
      const status = await request(server).get(bridgeBase()).set(auth(ownerToken)).expect(200);
      expect(status.body.binding).toBeNull();
    });

    it('an edge session belonging to a real ADMIN is refused too — the second lock', async () => {
      // The non-guest ticket carries the OWNER's subject, and the owner genuinely
      // holds `admin` on this organization. Narrowing the guard alone would let
      // this through on the real OpenFGA check; binding a customer workspace is a
      // console decision by a person, not something an incident-scoped credential
      // living inside an agent's configuration gets to do.
      const { token } = await joinedEdgeSession();
      await request(server)
        .post(bridgeBase())
        .set(auth(token))
        .send({ workspaceRef: WORKSPACE, channelRef: CHANNEL })
        .expect(403);
    });

    it('the owner, over an ordinary session, still binds it', async () => {
      const bound = await request(server)
        .post(bridgeBase())
        .set(auth(ownerToken))
        .send({ workspaceRef: WORKSPACE, channelRef: CHANNEL, inboundVotesEnabled: true })
        .expect(201);
      expect(bound.body).toMatchObject({ channelRef: CHANNEL, inboundVotesEnabled: true });
    });

    it('THE BYPASS: a guest cannot self-grant the standing approval', async () => {
      const guestToken = await redeemEdgeToken('Approval Guest');
      await request(server).post(`${bridgeBase()}/approval`).set(auth(guestToken)).expect(403);
      const status = await request(server).get(bridgeBase()).set(auth(ownerToken)).expect(200);
      expect(status.body.approval).toMatchObject({ valid: false });
    });

    it('nor revoke one — a credential that cannot grant must not churn one', async () => {
      const guestToken = await redeemEdgeToken('Revoking Guest');
      await request(server).delete(`${bridgeBase()}/approval`).set(auth(guestToken)).expect(403);
    });

    it('the owner, over an ordinary session, still grants and revokes it', async () => {
      const granted = await request(server)
        .post(`${bridgeBase()}/approval`)
        .set(auth(ownerToken))
        .expect(201);
      expect(granted.body.approvedByUserId).toBeTruthy();
      const status = await request(server).get(bridgeBase()).set(auth(ownerToken)).expect(200);
      expect(status.body.approval).toMatchObject({ valid: true });
      await request(server).delete(`${bridgeBase()}/approval`).set(auth(ownerToken)).expect(200);
    });
  });
});
