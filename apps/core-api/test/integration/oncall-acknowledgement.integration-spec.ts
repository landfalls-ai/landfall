// oncall-acknowledgement.integration-spec.ts — feature 055 US1 + US2 + US3 GATE
// (Testcontainers: real Postgres + NATS). Drives the ONE-CLICK acknowledgement link
// from a paging DM end to end against the real, unguarded
// `GET /o/:slug/incidents/:id/oncall/ack/:ticket` route, and asserts the four
// properties that make that route safe to leave unauthenticated (spec.md US1
// scenarios 1-3, FR-004/FR-006, quickstart.md §2.1-2.3):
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
// The room-side acknowledgement (US2, `POST .../oncall/ack`) and the cross-path
// idempotency between the two surfaces are covered by the second group below
// (T014/#451, FR-009/FR-010). Those cases exist because the two surfaces reach the
// timeline by DIFFERENT authorities — a signed ticket naming a responder, versus a
// session correlated to one — and the at-most-once guarantee is only real if it
// holds ACROSS them, not merely within each. They share this file's stack and
// helpers deliberately: a responder acking on one surface and then the other is a
// single sequence over one incident, and splitting it across files would mean
// asserting one half of it against a timeline the other half never touched.
//
// The third group covers what the ROOM is shown (US3, T017/#454): `join-states`
// reporting `acknowledged` for a responder who answered but has not arrived,
// presence outranking that once they do (FR-007/FR-008), and a re-page resetting
// the display so a superseded answer never reads as coverage of the current page
// (SC-004).
//
// No Slack or PagerDuty network call is made anywhere in this spec.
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

describe('page acknowledgement — Slack link + room button (feature 055 US1/US2)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let tickets: AckTicketService;
  let token: string;
  const slug = 'ack-org';

  /** The signed-in account every test in this file drives the API with. The room
   *  acknowledgement path correlates a SESSION to a roster entry, so this address
   *  is also what `pagedAsOwner()` below puts on the roster to make that account
   *  the paged responder. */
  const OWNER_EMAIL = 'ack-owner@example.com';

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    tickets = stack.app.get(AckTicketService);
    token = await onboardUser(stack.app, OWNER_EMAIL);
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
   * One responder on a seeded round. A bare string keeps the original default —
   * a responder reachable only at `acme.example`, which no test account here can
   * ever be correlated to. The object form exists for the room-acknowledgement
   * cases, which need the paged responder to BE the signed-in account.
   */
  type SeedResponder = string | { responderId: string; email: string };

  /**
   * Seed the paging round the ticket will name — the same "mocked PagerDuty read"
   * shape `oncall-paging-slack.integration-spec.ts` uses: an `oncall.resolved`
   * event whose `lookupSeq` is the seq it lands at, which is what `rosterHistory`
   * matches a ticket's `resolutionSeq` against. Returns that round's seq.
   */
  async function seedRoster(id: string, responders: SeedResponder[] = ['PUSER1', 'PUSER2']): Promise<number> {
    const responderIds = responders.map((r) => (typeof r === 'string' ? r : r.responderId));
    const emailOf = (i: number): string => {
      const r = responders[i];
      return typeof r === 'string' ? `${r.toLowerCase()}@acme.example` : r.email;
    };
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
            email: emailOf(i),
            slackHandle: emailOf(i),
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

  // ---------------------------------------------------------------------------
  // US2 — acknowledging from inside the room, and the idempotency BETWEEN the two
  // surfaces (T014/#451, FR-009/FR-010).
  //
  // The room route carries no body: who is acknowledging comes from the session
  // and nowhere else, so these cases are as much about WHO the server decides the
  // caller is as about what it appends.
  // ---------------------------------------------------------------------------

  /** The responder id used whenever the paged responder is the signed-in account. */
  const ME = 'PROOM1';

  /** A round on which the signed-in account IS the paged primary — the roster entry
   *  carries its email, which is the only handle a session and a PagerDuty responder
   *  share. Returns that round's seq. */
  const pagedAsOwner = (id: string): Promise<number> =>
    seedRoster(id, [{ responderId: ME, email: OWNER_EMAIL }, 'PUSER2']);

  /** Press the button in the room: an authenticated POST with no body at all. */
  const ackFromRoom = (id: string) =>
    request(server).post(`/o/${slug}/incidents/${id}/oncall/ack`).set(auth());

  it('scenario 4: an authenticated, actually-paged responder acking from the room appends exactly one event', async () => {
    const id = await openIncident();
    const round = await pagedAsOwner(id);

    const res = await ackFromRoom(id).expect(200);
    expect(res.body).toMatchObject({
      responderId: ME,
      resolutionSeq: round,
      channel: 'room',
      alreadyAcknowledged: false,
    });

    const acks = ackEvents(await timeline(id));
    expect(acks).toHaveLength(1);
    // `channel: 'room'` is the whole reason the field exists — the same fact
    // arriving by two routes has to stay distinguishable in the postmortem.
    expect(acks[0].payload).toMatchObject({
      responderId: ME,
      resolutionSeq: round,
      channel: 'room',
    });

    // Pressing it twice is a person double-clicking, not a second acknowledgement.
    const again = await ackFromRoom(id).expect(200);
    expect(again.body.alreadyAcknowledged).toBe(true);
    expect(await ackCount(id)).toBe(1);
  }, 120_000);

  it('scenario 5: a session-authenticated user who was NOT paged is rejected, with zero events (FR-006)', async () => {
    const id = await openIncident();
    // A real, fully authorized member of this organization — they can open this
    // incident and read this timeline. They are simply not on the roster. Holding
    // a session must not be the same thing as having been paged, or the room's
    // acknowledgement would say the on-call engineer answered when a bystander
    // clicked, and the escalation everyone is relying on would stand down.
    await seedRoster(id, ['PUSER1', 'PUSER2']);

    await ackFromRoom(id).expect(403);
    expect(await ackCount(id)).toBe(0);
  }, 120_000);

  it('scenario 6: Slack ack then room ack for the same round → one event total, second call succeeds (FR-009/FR-010)', async () => {
    const id = await openIncident();
    const round = await pagedAsOwner(id);
    const ticket = await tickets.mintAckTicket(id, ME, round);

    const viaSlack = await redeem(id, ticket).expect(200);
    expect(viaSlack.body.alreadyAcknowledged).toBe(false);
    expect(await ackCount(id)).toBe(1);

    // The responder taps the DM link on their phone, then opens the room and sees
    // an acknowledge button. Pressing it must not record a second acknowledgement,
    // and must not read as a failure — they already did the thing being asked.
    const viaRoom = await ackFromRoom(id).expect(200);
    expect(viaRoom.body).toMatchObject({
      responderId: ME,
      resolutionSeq: round,
      alreadyAcknowledged: true,
    });
    expect(await ackCount(id)).toBe(1);

    // The one recorded event still says how the acknowledgement ACTUALLY arrived;
    // the later call reports the existing state rather than restating its own.
    const acks = ackEvents(await timeline(id));
    expect(acks[0].payload).toMatchObject({ channel: 'slack' });
  }, 120_000);

  it('scenario 7: room ack then Slack ack for the same round → one event total, second call succeeds (FR-009/FR-010)', async () => {
    const id = await openIncident();
    const round = await pagedAsOwner(id);
    const ticket = await tickets.mintAckTicket(id, ME, round);

    const viaRoom = await ackFromRoom(id).expect(200);
    expect(viaRoom.body.alreadyAcknowledged).toBe(false);
    expect(await ackCount(id)).toBe(1);

    // The mirror of scenario 6: acknowledged in the room, then the DM link is
    // tapped anyway (or previewed by Slack). Same answer in the other direction —
    // the guarantee is a property of the timeline, so neither surface is the
    // privileged one.
    const viaSlack = await redeem(id, ticket).expect(200);
    expect(viaSlack.body).toMatchObject({
      responderId: ME,
      resolutionSeq: round,
      alreadyAcknowledged: true,
    });
    expect(await ackCount(id)).toBe(1);

    const acks = ackEvents(await timeline(id));
    expect(acks[0].payload).toMatchObject({ channel: 'room' });
  }, 120_000);

  // ---------------------------------------------------------------------------
  // US3 — what the ROOM sees (T017/#454, FR-007/FR-008, SC-003/SC-004).
  //
  // `join-states` is the surface the people running the incident actually look at,
  // so these cases are about the three answers it must keep straight: someone who
  // answered but has not arrived, someone who answered and then arrived, and
  // someone whose answer belongs to a page that has since been superseded.
  // ---------------------------------------------------------------------------

  /** The room's per-responder view. */
  async function joinStateOf(id: string, responderId: string): Promise<string | undefined> {
    const res = await request(server)
      .get(`/o/${slug}/incidents/${id}/oncall/join-states`)
      .set(auth())
      .expect(200);
    return (res.body.items as Array<{ responderId: string; join: string }>).find(
      (i) => i.responderId === responderId,
    )?.join;
  }

  /**
   * Put a responder in the room, as presence sees it. Presence carries no email —
   * it correlates on the platform actor id — so the responder id is used as the
   * actor id here, which is exactly the handle `matchesResponderIdentity` shares
   * between the two surfaces.
   */
  async function joinRoom(id: string, responderId: string): Promise<void> {
    const tl = await timeline(id);
    const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    await request(server)
      .post(`/o/${slug}/incidents/${id}/events`)
      .set(auth())
      .send({
        type: 'edge.participant.joined',
        expectedSeq: seq,
        payload: {
          humanActorId: responderId,
          agentInstanceId: `${responderId}-agent`,
          displayName: 'Responder 1',
          kind: 'member',
        },
      })
      .expect(201);
  }

  it('scenario 8: a responder who acknowledged but has not arrived reads as `acknowledged` (FR-007)', async () => {
    const id = await openIncident();
    await pagedAsOwner(id);
    await ackFromRoom(id).expect(200);

    // The distinction this state exists to draw: someone answered the page. It is
    // not the same as nobody responding, and it is not the same as them being here.
    expect(await joinStateOf(id, ME)).toBe('acknowledged');
    // A responder on the same round who did neither is still plainly not-joined,
    // so `acknowledged` is attributable to the acknowledgement and not to being
    // on the roster at all.
    expect(await joinStateOf(id, 'PUSER2')).toBe('not-joined');
  }, 120_000);

  it('scenario 9: presence outranks acknowledgement — an acked responder who arrived reads as `joined-present` (FR-008)', async () => {
    const id = await openIncident();
    await pagedAsOwner(id);
    await ackFromRoom(id).expect(200);
    expect(await joinStateOf(id, ME)).toBe('acknowledged');

    // They clicked, then walked in. Presence is the stronger and more current
    // signal, so the room should show them here rather than still merely
    // acknowledged — a click can be stale, being in the room cannot.
    await joinRoom(id, ME);
    expect(await joinStateOf(id, ME)).toBe('joined-present');

    // The acknowledgement itself is not rewritten or removed by arriving; it stays
    // on the timeline, which is where the history lives.
    expect(await ackCount(id)).toBe(1);
  }, 120_000);

  it("scenario 10: a new paging round resets the display — the prior round's acker is not-joined again (SC-004)", async () => {
    const id = await openIncident();
    const first = await pagedAsOwner(id);
    await ackFromRoom(id).expect(200);
    expect(await joinStateOf(id, ME)).toBe('acknowledged');

    // A re-page. The round is seeded the same way every other round in this file
    // is, rather than through `POST .../oncall/resolve`: with no PagerDuty
    // configured for the tenant, that endpoint records an honest `lookup-failed`
    // with an EMPTY roster, which cannot express "the same responder, paged
    // again" — and an empty roster would make this assertion vacuously true by
    // removing the responder rather than by resetting their state.
    const second = await pagedAsOwner(id);
    expect(second).toBeGreaterThan(first);

    // The old acknowledgement is real history and stays on the timeline, but it
    // must stop counting: showing the responder as having answered the CURRENT
    // page — which nobody has picked up — would tell the room the incident is
    // covered while the re-page sits unanswered.
    expect(await joinStateOf(id, ME)).toBe('not-joined');
    expect(await ackCount(id)).toBe(1);

    // And acknowledging the new round is a first acknowledgement, not a duplicate.
    const res = await ackFromRoom(id).expect(200);
    expect(res.body).toMatchObject({ resolutionSeq: second, alreadyAcknowledged: false });
    expect(await ackCount(id)).toBe(2);
    expect(await joinStateOf(id, ME)).toBe('acknowledged');
  }, 120_000);
});
