// oncall-acknowledgement.integration-spec.ts — feature 055 US1 GATE (Testcontainers:
// real Postgres + NATS). Drives the ONE-CLICK acknowledgement link from a paging DM
// end to end against the real, unguarded `GET /o/:slug/incidents/:id/oncall/ack/:ticket`
// route, and asserts the four properties that make that route safe to leave
// unauthenticated (spec.md US1 scenarios 1-3, FR-004/FR-006, quickstart.md §2.1-2.3):
//
//   1. a valid redemption appends EXACTLY ONE `oncall.page.acknowledged` event;
//   2. redeeming the same link again appends NOTHING MORE and still succeeds —
//      a link preview, a retried tap or a mail-client prefetch cannot produce a
//      second acknowledgement, and must not tell the responder they failed;
//   3. a ticket naming a responder who was not paged for that round is REJECTED
//      with zero events appended;
//   4. an EXPIRED ticket is rejected with zero events appended.
//
// The at-most-once guarantee under test lives in the incident's own timeline, not
// in the ticket — `AckTicketService` deliberately never marks a ticket consumed —
// so these assertions are all counts over the real appended timeline, read back
// through the API rather than inspected in process.
//
// Tickets are minted through the application's OWN `AckTicketService` (resolved
// from the booted container), so this spec exercises the same mint→redeem pair a
// real page produces rather than a hand-rolled imitation of it. The one exception
// is the expired ticket, which cannot be minted through the service at all — its
// TTL is a fixed 24h — and is therefore signed directly with the same key, issuer
// and audience, differing ONLY in already being past its expiry.
//
// The room-side acknowledgement (US2) and the cross-path idempotency between the
// two surfaces (FR-009/FR-010) are deliberately NOT covered here; they are T014's
// (#451) subject. No Slack or PagerDuty network call is made anywhere in this spec.
import request from 'supertest';
import { SignJWT } from 'jose';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';
import { AckTicketService, ACK_TICKET_AUDIENCE } from '../../src/oncall/ack-ticket.service';
import { LANDFALL_SESSION_ISSUER } from '../../src/onboarding/session-auth.guard';

/** The event type the whole feature is counted in. Spelled literally, exactly as
 *  `oncall-paging-slack.integration-spec.ts` spells `oncall.resolved`: this suite
 *  is asserting the shape that reaches the wire, so it should not be able to
 *  follow a rename of the constant the producer uses. */
const ACK_EVENT = 'oncall.page.acknowledged';

/** Matches `bootstrap.ts`, which pins `AUTH_SESSION_SECRET` for the booted app.
 *  Only used to forge the expired ticket in the last case. */
const SESSION_SECRET = new TextEncoder().encode('integration-test-session-secret');

describe('page acknowledgement — Slack ack-link redemption (feature 055 US1)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let tickets: AckTicketService;
  let token: string;
  const slug = 'ack-org';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    tickets = stack.app.get(AckTicketService);
    token = await onboardUser(stack.app, 'ack-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ack Org', slug })
      .expect(201);
  }, 180_000);

  // Close the app only — the containers are shared across every spec file in this
  // project (`maxWorkers: 1`, one Postgres/NATS/OpenFGA for the whole run), so
  // calling `stack.stop()` here would tear infrastructure out from under the next
  // spec file. Same teardown as every sibling suite.
  afterAll(async () => {
    await stack?.app?.close();
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  async function openIncident(): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'Checkout latency', entityHint: 'service:checkout', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }

  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (
      await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)
    ).body as TimelineEvent[];
  }

  const ackEvents = (tl: TimelineEvent[]): TimelineEvent[] => tl.filter((e) => e.type === ACK_EVENT);

  async function ackCount(id: string): Promise<number> {
    return ackEvents(await timeline(id)).length;
  }

  /**
   * Seed the paging round the ticket will name — the same "mocked PagerDuty read"
   * shape `oncall-paging-slack.integration-spec.ts` uses: an `oncall.resolved`
   * event whose `lookupSeq` is the seq it lands at, which is what `rosterHistory`
   * matches a ticket's `resolutionSeq` against. Returns that round's seq.
   */
  async function seedRoster(id: string, responderIds: string[] = ['PUSER1', 'PUSER2']): Promise<number> {
    const tl = await timeline(id);
    const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({
        type: 'oncall.resolved',
        expectedSeq: seq,
        payload: {
          lookupSeq: seq,
          outcome: 'resolved',
          serviceRef: 'svc_checkout',
          query: 'GET /oncalls?escalation_policy_ids[]=PABC123',
          responders: responderIds.map((responderId, i) => ({
            responderId,
            displayName: `Responder ${i + 1}`,
            email: `${responderId.toLowerCase()}@acme.example`,
            slackHandle: `${responderId.toLowerCase()}@acme.example`,
            slackReachable: 'reachable',
            role: i === 0 ? 'primary' : 'secondary',
            escalationPolicyRef: 'PABC123',
          })),
          at: new Date().toISOString(),
        },
      })
      .expect(201);
    return seq;
  }

  /** Follow the link exactly as a responder's browser would: an unauthenticated GET. */
  const redeem = (id: string, ticket: string) =>
    request(server).get(`/o/${slug}/incidents/${id}/oncall/ack/${ticket}`);

  it('scenario 1: a valid redemption appends exactly one acknowledgement — with no session', async () => {
    const id = await openIncident();
    const round = await seedRoster(id);
    const ticket = await tickets.mintAckTicket(id, 'PUSER1', round);

    const res = await redeem(id, ticket).expect(200);
    expect(res.body).toMatchObject({
      responderId: 'PUSER1',
      resolutionSeq: round,
      channel: 'slack',
      alreadyAcknowledged: false,
    });

    const acks = ackEvents(await timeline(id));
    expect(acks).toHaveLength(1);
    // The event records WHO, WHICH ROUND and THROUGH WHICH SURFACE — the three
    // things a postmortem needs to tell one acknowledgement from another.
    expect(acks[0].payload).toMatchObject({
      responderId: 'PUSER1',
      resolutionSeq: round,
      channel: 'slack',
    });
    expect(typeof (acks[0].payload as Record<string, unknown>)['at']).toBe('string');
  }, 120_000);

  it('scenario 2: redeeming the same link twice appends only one event, and the second call still succeeds (FR-004)', async () => {
    const id = await openIncident();
    const round = await seedRoster(id);
    const ticket = await tickets.mintAckTicket(id, 'PUSER2', round);

    const first = await redeem(id, ticket).expect(200);
    expect(first.body.alreadyAcknowledged).toBe(false);
    expect(await ackCount(id)).toBe(1);

    // Same link again — a retried tap, a Slack unfurl, a prefetch. Success, not an
    // error: the responder did what was asked, and an error would send them looking
    // for a problem that does not exist.
    const second = await redeem(id, ticket).expect(200);
    expect(second.body).toMatchObject({
      responderId: 'PUSER2',
      resolutionSeq: round,
      channel: 'slack',
      alreadyAcknowledged: true,
    });
    expect(await ackCount(id)).toBe(1);

    // A third redemption is still the same answer — idempotency is a property of
    // the timeline, not a one-shot flag that could be consumed by the second call.
    const third = await redeem(id, ticket).expect(200);
    expect(third.body.alreadyAcknowledged).toBe(true);
    expect(await ackCount(id)).toBe(1);
  }, 120_000);

  it('scenario 3: a ticket naming a responder who was not paged is rejected, with zero events (FR-006)', async () => {
    const id = await openIncident();
    const round = await seedRoster(id, ['PUSER1']);

    // Correctly signed, correct incident, correct round — but this responder is
    // not on that round's roster. Being able to mint a valid ticket must not be
    // the same thing as being paged.
    const ticket = await tickets.mintAckTicket(id, 'PUSER-NEVER-PAGED', round);
    await redeem(id, ticket).expect(403);
    expect(await ackCount(id)).toBe(0);

    // A ticket for a round that does not exist on this incident is refused the
    // same way — the round is part of what the ticket authorises, not decoration.
    const staleRound = await tickets.mintAckTicket(id, 'PUSER1', round + 999);
    await redeem(id, staleRound).expect(403);
    expect(await ackCount(id)).toBe(0);
  }, 120_000);

  it('scenario 3b: a ticket minted for another incident is rejected on this one, with zero events', async () => {
    const mine = await openIncident();
    const other = await openIncident();
    const round = await seedRoster(mine);
    await seedRoster(other);

    // Valid ticket, real responder, real round — for a DIFFERENT incident. Refused
    // with the same 401 as a bad signature: this route is unauthenticated and
    // enumerable, so "valid ticket, wrong incident" must not be distinguishable.
    const ticket = await tickets.mintAckTicket(other, 'PUSER1', round);
    await redeem(mine, ticket).expect(401);
    expect(await ackCount(mine)).toBe(0);
    expect(await ackCount(other)).toBe(0);
  }, 120_000);

  it('scenario 3c: an expired ticket is rejected, with zero events', async () => {
    const id = await openIncident();
    const round = await seedRoster(id);

    // Identical to a real ticket in every respect the verifier checks — same key,
    // same issuer, same audience, same claims, a responder genuinely on the round —
    // except that it expired an hour ago. Minted here rather than through
    // `AckTicketService` because that service's 24h TTL is fixed by design.
    const expired = await new SignJWT({ incidentId: id, responderId: 'PUSER1', resolutionSeq: round })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setAudience(ACK_TICKET_AUDIENCE)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(SESSION_SECRET);

    await redeem(id, expired).expect(401);
    expect(await ackCount(id)).toBe(0);

    // And a garbage ticket is refused identically — same status, same body — so the
    // response cannot be used to learn whether a real ticket ever existed.
    const garbage = await redeem(id, 'not-a-jwt-at-all').expect(401);
    expect(await ackCount(id)).toBe(0);
    expect(garbage.body.message).toBe('Acknowledgement link is invalid or expired');
  }, 120_000);
});
