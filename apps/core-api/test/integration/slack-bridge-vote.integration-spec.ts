// slack-bridge-vote.integration-spec.ts (Landfall Edge US8, T192) — US8's
// Independent Test for the INBOUND half: "a vote cast from Slack is counted
// ONCE, and does not duplicate a vote the same human cast in the panel."
//
// ⚠️ THIS IS THE ONE ASSERTION THAT CANNOT BE MADE ANYWHERE ELSE, and it is the
// reason this file exists rather than more unit tests. `voterKey` collapses a
// panel vote and a chat vote into one voter IF AND ONLY IF both carry the same
// `humanActorId` — a property that spans the HTTP surface, the signature guard,
// the reverse identity resolution, `ProposalsService`, and `libs/vetting`'s
// tally. Each of those is unit-tested in isolation and every one of them can be
// individually correct while the composition double-counts. And the failure is
// silent: the proposal simply reaches a majority nobody gave it, which LOOKS
// LIKE CONSENSUS rather than like a bug.
//
// ⚠️ WHAT IS FAKED HERE, AND WHY IT IS EXACTLY ONE THING. The Slack API call
// that turns a user id into a profile (`users.info`) is stubbed on the live
// `IntegrationsService` instance — reaching slack.com from CI is not a test.
// Everything else runs for real: the real route, the real signature guard over
// real form bytes, real Postgres, the real binding index, the real
// `ProposalsService`, the real tally. The stubbed call's own contract is
// covered separately, against an injected fake `WebClient`, in
// `libs/integrations/test/slack-send.contract-spec.ts`.
//
// Note that nothing here runs on a PR: `integration` is `workflow_dispatch`-only
// on both `dev` and `main`.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IntegrationsService } from '../../src/integrations/integrations.service';
import { signSlackDelivery, slackFixture } from '../fixtures/slack-interactivity';

const SLUG = 'slack-bridge-org';
const OWNER = 'slack-bridge-owner@example.com';
const SIGNING_SECRET = 'integration-test-slack-signing-secret';
const WORKSPACE = 'T0ACME';
const CHANNEL = 'C0INC';
const SLACK_USER = 'U0DANA';

interface ProposalView {
  proposalId: string;
  state: string;
  tally: { joinedHumanCount: number; humanFor: number; humanAgainst: number };
  votes: Array<{ displayName: string; position: string; castVia?: string }>;
}

describe('vote-from-Slack (US8 scenario 2 / FR-053) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  let incidentId: string;
  let proposalId: string;
  let readSlackUser: jest.SpyInstance;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, OWNER);
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Slack Bridge Org', slug: SLUG })
      .expect(201);

    const trig = await request(server)
      .post(`/o/${SLUG}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Checkout latency', entityHint: 'service:checkout', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;

    // The signing secret is an ordinary per-tenant integration secret, written
    // through the real admin route — nothing here reaches around the HTTP
    // surface to seed a credential.
    await request(server)
      .post(`/o/${SLUG}/integrations/slack/configure`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { botToken: 'xoxb-integration-test', signingSecret: SIGNING_SECRET } })
      .expect(201);

    // THE ONE STUB. See this file's header for what it stands in for and where
    // its own contract is tested.
    readSlackUser = jest
      .spyOn(stack.app.get(IntegrationsService), 'readSlackUser')
      .mockImplementation(async (_slug: string, userId: string) =>
        userId === SLACK_USER ? { email: OWNER, displayName: 'Dana Ops' } : { unmatched: true as const },
      );
  }, 240_000);

  afterAll(async () => {
    readSlackUser?.mockRestore();
    await stack?.stop();
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const edge = () => `/o/${SLUG}/incidents/${incidentId}/edge`;
  const proposals = async (): Promise<ProposalView[]> =>
    (await request(server).get(`${edge()}/proposals`).set(auth()).expect(200)).body as ProposalView[];

  /** Post one signed interactivity delivery, exactly as Slack would. */
  const deliver = (
    overrides: Record<string, unknown> = {},
    options: { secret?: string; nowMs?: number } = {},
  ) => {
    const payload = slackFixture('block-actions-vote', {
      team: { id: WORKSPACE },
      channel: { id: CHANNEL },
      user: { id: SLACK_USER },
      ...overrides,
    });
    const signed = signSlackDelivery(payload, options.secret ?? SIGNING_SECRET, options.nowMs);
    let req = request(server).post(`/triggers/slack/${SLUG}`);
    for (const [name, value] of Object.entries(signed.headers)) req = req.set(name, value);
    // ⚠️ `.send(string)` — the EXACT bytes that were signed. `.send(object)`
    // would let supertest re-serialize the form, and a re-serialized body fails
    // every signature.
    return req.send(signed.body);
  };

  it('binds the bridge, opens a proposal, and takes a PANEL vote first', async () => {
    // A channel must exist before it can be bridged; both go through their real
    // routes.
    await request(server)
      .post(`/o/${SLUG}/incidents/${incidentId}/oncall/channel/ensure`)
      .set(auth())
      .expect(200);
    const bound = await request(server)
      .post(`/o/${SLUG}/incidents/${incidentId}/oncall/chat-bridge`)
      .set(auth())
      .send({ workspaceRef: WORKSPACE, channelRef: CHANNEL, inboundVotesEnabled: true })
      .expect(201);
    expect(bound.body).toMatchObject({ channelRef: CHANNEL, inboundVotesEnabled: true });

    const opened = await request(server)
      .post(`${edge()}/proposals`)
      .set(auth())
      .send({
        statement: 'Roll back the origin deploy',
        subject: 'origin-deploy',
        idempotencyKey: 'us8-open-proposal-1',
      })
      .expect(201);
    proposalId = opened.body.proposalId as string;

    await request(server)
      .post(`${edge()}/proposals/${proposalId}/vote`)
      .set(auth())
      .send({ position: 'oppose', idempotencyKey: 'us8-panel-vote-1' })
      .expect(201);

    const [view] = await proposals();
    expect(view.votes).toHaveLength(1);
    expect(view.votes[0]).toMatchObject({ position: 'oppose', castVia: 'web' });
    expect(view.tally.humanAgainst).toBe(1);
    expect(view.tally.humanFor).toBe(0);
  }, 120_000);

  it('THE ASSERTION: the same human voting from Slack counts ONCE, and REPLACES', async () => {
    const res = await deliver({ actions: [{ action_id: 'landfall-vote:support', value: proposalId }] }).expect(200);
    expect(res.body).toEqual({ outcome: 'recorded' });

    const [view] = await proposals();
    // BOTH arrivals are on the append-only record — a vote is a fact, and
    // `castVia` is the provenance that says where each came from.
    expect(view.votes).toHaveLength(2);
    expect(view.votes.map((v) => v.castVia)).toEqual(['web', 'chat-bridge']);

    // ⚠️ AND THE TALLY COUNTS ONE VOTER. Not two. `tallyPositions`'s latest-wins
    // map is keyed on `voterKey(actor)` = `human:<humanActorId>`, so the Slack
    // vote REPLACED the panel vote rather than accumulating beside it — which
    // only holds because the reverse identity resolution produced the same
    // `humanActorId` the session subject carries.
    expect(view.tally.humanFor).toBe(1);
    expect(view.tally.humanAgainst).toBe(0);
    expect(view.tally.humanFor + view.tally.humanAgainst).toBe(1);
  }, 120_000);

  it('records the inbound attempt on the room’s own timeline (FR-012: never silent)', async () => {
    const events = (
      await request(server).get(`/o/${SLUG}/incidents/${incidentId}/events`).set(auth()).expect(200)
    ).body as Array<{ type: string; payload: Record<string, unknown> }>;
    const recorded = events.filter((e) => e.type === 'chat.bridge.vote');
    expect(recorded).not.toHaveLength(0);
    expect(recorded.at(-1)?.payload).toMatchObject({ outcome: 'recorded', position: 'support', proposalId });
  }, 120_000);

  it('a Slack user who is NOT a Landfall member is REFUSED — never given a synthetic id', async () => {
    const before = (await proposals())[0];
    const res = await deliver({
      user: { id: 'U0STRANGER' },
      actions: [{ action_id: 'landfall-vote:oppose', value: proposalId }],
    }).expect(200);
    // 200 because Slack shows the clicking user a failure banner on any non-2xx
    // and retries nothing; the REFUSAL is recorded, not returned.
    expect(res.body).toEqual({ outcome: 'ignored' });

    const after = (await proposals())[0];
    expect(after.votes).toHaveLength(before.votes.length);
    expect(after.tally.humanFor).toBe(before.tally.humanFor);
  }, 120_000);

  it('an unsigned, wrongly-signed or REPLAYED delivery is refused with one uniform 401', async () => {
    const bodies: unknown[] = [];

    const unsigned = await request(server)
      .post(`/triggers/slack/${SLUG}`)
      .set('content-type', 'application/x-www-form-urlencoded')
      .send('payload=%7B%7D')
      .expect(401);
    bodies.push(unsigned.body);

    const wrongSecret = await deliver({}, { secret: 'not-the-signing-secret' }).expect(401);
    bodies.push(wrongSecret.body);

    // A capture replayed an hour later. This is the one that matters most on
    // this route: a replay is a VOTE re-cast at a moment its author did not
    // choose, on a proposal whose standing has moved.
    const replayed = await deliver({}, { nowMs: Date.now() - 3_600_000 }).expect(401);
    bodies.push(replayed.body);

    // An unknown org must be indistinguishable from a wrong signature, or the
    // route is a customer-enumeration oracle.
    const unknownOrg = await request(server)
      .post('/triggers/slack/no-such-org')
      .set('content-type', 'application/x-www-form-urlencoded')
      .send('payload=%7B%7D')
      .expect(401);
    bodies.push(unknownOrg.body);

    for (const body of bodies) expect(body).toEqual(bodies[0]);
    expect(bodies[0]).toEqual({ error: 'unauthorized' });
  }, 120_000);

  it('an unknown channel addresses nothing — and another tenant’s channel is the SAME miss', async () => {
    const before = (await proposals())[0];
    const res = await deliver({
      channel: { id: 'C0SOMEWHERE-ELSE' },
      actions: [{ action_id: 'landfall-vote:oppose', value: proposalId }],
    }).expect(200);
    expect(res.body).toEqual({ outcome: 'ignored' });
    expect((await proposals())[0].votes).toHaveLength(before.votes.length);
  }, 120_000);
});
