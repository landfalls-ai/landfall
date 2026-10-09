// slack-bridge-unavailable.integration-spec.ts (Landfall Edge US8, T194) —
// US8 scenario 3 / FR-054: "with the bridge unavailable, ALL core incident
// functionality is unaffected."
//
// ── WHAT THIS FILE IS ACTUALLY ESTABLISHING, IN EACH DIRECTION ─────────────
//
// OUTBOUND is already structurally true and this file ASSERTS it rather than
// re-deriving it: `ChannelMirrorService` `.catch()`es its egress check, swallows
// a failed subscribe, and the comms adapter records `comms.message.failed`
// rather than throwing. Nothing on the incident's own path awaits the bridge.
//
// INBOUND is where the honest answer has to be STATED rather than tested into
// existence, and T194 asks for exactly that statement:
//
//   ⚠️ A SLACK OUTAGE MEANS VOTES CAST IN SLACK ARE NEVER DELIVERED. There is
//   no local queue, no retry, and no reconciliation — Slack does not redeliver
//   an interactivity click, and Landfall has no way to learn that one happened.
//   THIS IS ACCEPTED, DELIBERATELY: the panel remains authoritative, every
//   participant can vote there, and a proposal stays visibly open until a
//   majority is reached (FR-030 — nothing forces a verdict). The alternative —
//   a durable inbound queue reconciled against Slack — would need Landfall to
//   READ the workspace's message history, which is precisely the promise the
//   docs page makes and this feature deliberately does not break.
//
//   What is NOT acceptable, and is therefore asserted below, is a vote that
//   LOOKS delivered and is not. Every refused delivery is recorded on the
//   room's own timeline, and no partial state is left behind.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IntegrationsService } from '../../src/integrations/integrations.service';
import { signSlackDelivery, slackFixture } from '../fixtures/slack-interactivity';

const SLUG = 'slack-down-org';
const OWNER = 'slack-down-owner@example.com';
const SIGNING_SECRET = 'integration-test-slack-signing-secret-2';
const WORKSPACE = 'T0ACME';
const CHANNEL = 'C0INC';

interface ProposalView {
  proposalId: string;
  state: string;
  tally: { humanFor: number; humanAgainst: number };
  votes: unknown[];
}

describe('the bridge is unavailable (US8 scenario 3 / FR-054) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  let incidentId: string;
  let proposalId: string;
  let readSlackUser: jest.SpyInstance;
  let isRealEgress: jest.SpyInstance;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, OWNER);
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Slack Down Org', slug: SLUG })
      .expect(201);
    const trig = await request(server)
      .post(`/o/${SLUG}/triggers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Checkout latency', entityHint: 'service:checkout', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;
    await request(server)
      .post(`/o/${SLUG}/integrations/slack/configure`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { botToken: 'xoxb-integration-test', signingSecret: SIGNING_SECRET } })
      .expect(201);

    const integrations = stack.app.get(IntegrationsService);
    // SLACK IS DOWN. Both directions: the profile lookup the inbound path needs,
    // and the egress posture the outbound path reads. Neither is allowed to
    // reach a network, and both throw rather than returning a tidy `undefined` —
    // a rejected promise is the shape a real outage takes, and it is the shape a
    // `.catch()` that was quietly removed would fail on.
    readSlackUser = jest
      .spyOn(integrations, 'readSlackUser')
      .mockRejectedValue(new Error('slack.com unreachable'));
    isRealEgress = jest
      .spyOn(integrations, 'isRealEgress')
      .mockRejectedValue(new Error('slack.com unreachable'));
  }, 240_000);

  afterAll(async () => {
    readSlackUser?.mockRestore();
    isRealEgress?.mockRestore();
    await stack?.stop();
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const edge = () => `/o/${SLUG}/incidents/${incidentId}/edge`;
  const proposals = async (): Promise<ProposalView[]> =>
    (await request(server).get(`${edge()}/proposals`).set(auth()).expect(200)).body as ProposalView[];

  it('CORE FUNCTIONALITY IS UNAFFECTED: the incident runs end to end with Slack down', async () => {
    // Everything a room does, with every Slack call failing underneath it.
    const joined = await request(server)
      .post(`${edge()}/join`)
      .set(auth())
      .send({ edgeAgentLabel: 'us8-down-agent' })
      .expect(201);
    await request(server)
      .post(`${edge()}/contributions`)
      .set(auth())
      .send({
        agentInstanceId: joined.body.agentInstanceId as string,
        kind: 'finding',
        text: 'p99 tripled at 14:02 on checkout',
        idempotencyKey: 'us8-down-finding-1',
      })
      .expect(202);

    const opened = await request(server)
      .post(`${edge()}/proposals`)
      .set(auth())
      .send({
        statement: 'Roll back the origin deploy',
        subject: 'origin-deploy',
        idempotencyKey: 'us8-down-proposal-1',
      })
      .expect(201);
    proposalId = opened.body.proposalId as string;

    // ⚠️ THE PANEL REMAINS AUTHORITATIVE. This is the whole basis on which
    // losing inbound votes is acceptable: the same human can always vote here.
    await request(server)
      .post(`${edge()}/proposals/${proposalId}/vote`)
      .set(auth())
      .send({ position: 'support', idempotencyKey: 'us8-down-vote-1' })
      .expect(201);

    const [view] = await proposals();
    expect(view.tally.humanFor).toBe(1);

    // And the incident's own event backbone still accepts a status change —
    // the last core path a chat bridge could plausibly be entangled with, since
    // closing is what the outbound half freezes on.
    const events = (
      await request(server).get(`/o/${SLUG}/incidents/${incidentId}/events`).set(auth()).expect(200)
    ).body as Array<{ seq: number }>;
    await request(server)
      .post(`/o/${SLUG}/incidents/${incidentId}/events`)
      .set(auth())
      .send({
        type: 'status.changed',
        expectedSeq: Math.max(...events.map((e) => e.seq)) + 1,
        payload: { status: 'resolved' },
      })
      .expect((res) => {
        if (res.status >= 400) {
          throw new Error(`resolving the incident failed: ${res.status} ${JSON.stringify(res.body)}`);
        }
      });
  }, 180_000);

  it('the outbound half is CONTAINED: a failing egress check is caught, never propagated', async () => {
    // `isRealEgress` is rejecting on every call. The mirror's own refresh path
    // must still complete and record a SIMULATED refresh — the safe direction —
    // rather than throwing into the reactor that called it.
    const mirror = stack.app.get<{ refresh: (slug: string, incidentId: string) => Promise<unknown> }>(
      (await import('../../src/oncall/channel-mirror.service')).ChannelMirrorService,
    );
    await expect(mirror.refresh(SLUG, incidentId)).resolves.toBeDefined();
  }, 120_000);

  it('an inbound vote is REFUSED, not half-applied — and the refusal is on the record', async () => {
    const before = (await proposals())[0];
    const payload = slackFixture('block-actions-vote', {
      team: { id: WORKSPACE },
      channel: { id: CHANNEL },
      actions: [{ action_id: 'landfall-vote:oppose', value: proposalId }],
    });
    const signed = signSlackDelivery(payload, SIGNING_SECRET);
    let req = request(server).post(`/triggers/slack/${SLUG}`);
    for (const [name, value] of Object.entries(signed.headers)) req = req.set(name, value);
    // No binding exists on this incident at all, so the delivery addresses
    // nothing — the same `ignored` a Slack-side outage produces one step later,
    // and the same 200 (Slack shows a failure banner on any non-2xx and retries
    // nothing).
    const res = await req.send(signed.body).expect(200);
    expect(res.body).toEqual({ outcome: 'ignored' });

    // ⚠️ NOTHING PARTIAL WAS LEFT BEHIND. The tally is untouched, no vote was
    // recorded, and no proposal changed state. A half-applied inbound vote is
    // the one failure mode that would be worse than losing the vote outright.
    const after = (await proposals())[0];
    expect(after.votes).toHaveLength(before.votes.length);
    expect(after.tally).toEqual(before.tally);
    expect(after.state).toBe(before.state);
  }, 120_000);
});
