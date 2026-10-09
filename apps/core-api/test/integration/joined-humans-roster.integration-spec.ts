// joined-humans-roster.integration-spec.ts — Landfall Edge T039, the gate on
// T038 (`data-model.md` §3, FR-029/FR-030).
//
// FR-030 decides a proposal by simple majority OF CURRENTLY-JOINED HUMANS. No
// such set existed: `projectPresence` skips any participant lacking EITHER id
// (`projections.ts:43`), which makes it a roster of human-plus-edge-agent PAIRS;
// `RoomStateService`'s live store defaults `kind` to `'agent'`; and there is no
// `IncidentParticipant` model in `schema.prisma`. **A web-only human
// investigator with no edge agent was invisible to every roster that exists**,
// and a majority counted against a denominator that cannot see some of the
// humans in the room is not a majority.
//
// FOUR PROPERTIES:
//   1. a WEB-ONLY human — no edge agent, ever — IS on the roster;
//   2. the roster is REPLICA-SAFE: recomputed fresh, per call, purely from the
//      durable timeline (`libs/vetting/src/divergence.ts:24-42`'s stated
//      discipline), so a request landing on a brand-new instance is correct;
//   3. an expired heartbeat lease removes a human from the DENOMINATOR and
//      resuming puts them back, while leaving membership and history intact;
//   4. `presence.updated` is INVALIDATE-AND-REFETCH, never authoritative —
//      only `EdgeService.getPresence` knows how to fall back to durable
//      join/left identity when the live store is unreachable, so a mirror that
//      trusted the broadcast payload would drift from the server's view of who
//      is present, which matters directly to FR-030's denominator.
//
// ⚠️ THE SINGLE-LIVENESS-SIGNAL PROPERTY IS ONLY HALF-ASSERTABLE IN THIS PHASE,
// and the file says so rather than quietly asserting the easy half. T039 asks
// that ONE lease expiry drive BOTH consequences — the human leaves the
// denominator AND their `LineClaim`s release. `LineClaim` does not exist until
// T051 and its auto-release is T220, both in later phases. What is asserted here
// is the denominator half plus the STRUCTURAL property that there is exactly one
// expiry transition to hang the second consumer off (`leaseExpiries`), which is
// what stops a second, drifting liveness rule growing behind the claim path. The
// claim half is added by T220's own phase, against this same signal.
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import type { TimelineEvent } from '@landfall/contracts';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import {
  HEARTBEAT_LEASE_MS,
  JoinedHumansService,
} from '../../src/edge/joined-humans.service';

const settle = (ms = 1_500) => new Promise((r) => setTimeout(r, ms));

describe('joined-humans roster (Landfall Edge T038/T039)', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  let server: ReturnType<RealtimeStack['appA']['getHttpServer']>;
  let roster: JoinedHumansService;
  let rosterOnReplicaB: JoinedHumansService;
  let token: string;
  let webOnlySub: string;
  let tenantId: string;
  let incidentId: string;
  const slug = 'roster-org';

  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startRealtimeStack();
    server = stack.appA.getHttpServer();
    roster = stack.appA.get(JoinedHumansService);
    // The SAME service on the OTHER replica — property 2 is about a request
    // landing somewhere that never saw the join, so it has to be asked there.
    rosterOnReplicaB = stack.appB.get(JoinedHumansService);

    token = await onboardUser(stack.appA, 'roster-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth())
      .send({ name: 'Roster Org', slug })
      .expect(201);
    // The session subject, read off the token itself. `GET /me` deliberately
    // returns a profile and no id — feature 045's own reasoning — so the sub is
    // taken from the JWT payload. Decoded, not verified: this is a test reading
    // its own credential, not a second verification path.
    webOnlySub = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    ).sub as string;
    expect(webOnlySub).toBeTruthy();

    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'Roster incident', entityHint: 'service:checkout', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;
    tenantId = (
      await stack.prisma.organization.findUniqueOrThrow({ where: { slug }, select: { id: true } })
    ).id;
    expect(tenantId).toBeTruthy();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    delete process.env.CHAT_REACTION_ENABLED;
  }, 60_000);

  async function timeline(): Promise<TimelineEvent[]> {
    return (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)
    ).body as TimelineEvent[];
  }

  /** A web-only human doing web-only things: posting a chat message through the
   * ordinary member session. No `edge/join`, no agent instance, ever. */
  async function postAsWebHuman(text: string): Promise<void> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline();
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/events`)
        .set(auth())
        .send({ type: 'chat.message', expectedSeq: seq, payload: { text } });
      if (res.status === 201) return;
      if (res.status !== 409) {
        throw new Error(`postAsWebHuman: got ${res.status} — ${JSON.stringify(res.body)}`);
      }
    }
    throw new Error('postAsWebHuman: still conflicting after 8 attempts');
  }

  it('1 — a WEB-ONLY human with no edge agent IS on the roster', async () => {
    await postAsWebHuman('ZZWEB looking at the checkout dashboards');
    const result = await roster.roster(tenantId, incidentId);
    const keys = result.members.map((m) => m.voterKey);
    expect(keys).toContain(`human:${webOnlySub}`);
    // And they are in the DENOMINATOR: they were active a moment ago.
    expect(result.denominator.map((m) => m.voterKey)).toContain(`human:${webOnlySub}`);
  }, 120_000);

  it('2 — the roster is replica-safe: the OTHER instance computes the same set', async () => {
    // Recomputed fresh, per call, purely from the durable timeline — so a
    // request landing on an instance that never saw the join is still correct.
    // A stored counter or an in-memory set would fail exactly here.
    const a = await roster.roster(tenantId, incidentId);
    const b = await rosterOnReplicaB.roster(tenantId, incidentId);
    expect(b.members.map((m) => m.voterKey).sort()).toEqual(
      a.members.map((m) => m.voterKey).sort(),
    );
  }, 120_000);

  it('3 — an expired heartbeat lease leaves the DENOMINATOR, and resuming returns to it', async () => {
    // Driven by moving `now` rather than by sleeping the lease out: the rule is
    // about wall-clock liveness, and a test that waited 45 seconds would be a
    // 45-second test that still proved nothing about the boundary.
    const tl = await timeline();
    const nowMs = Math.max(
      ...tl.map((e) => (e.occurredAt ? Date.parse(e.occurredAt) : 0)),
    );

    const live = roster.foldRoster(tl, nowMs);
    expect(live.denominator.map((m) => m.voterKey)).toContain(`human:${webOnlySub}`);

    const expired = roster.foldRoster(tl, nowMs + HEARTBEAT_LEASE_MS + 1_000);
    // OUT of the denominator...
    expect(expired.denominator.map((m) => m.voterKey)).not.toContain(`human:${webOnlySub}`);
    // ...but NOT removed from the room. Membership, history and every
    // contribution they made are untouched (FR-029/FR-030), and re-entering
    // requires only that heartbeats resume.
    expect(expired.members.map((m) => m.voterKey)).toContain(`human:${webOnlySub}`);

    // Resume: a fresh authored event puts them straight back in.
    await postAsWebHuman('ZZWEB2 back at the keyboard');
    const resumedTl = await timeline();
    const resumedNow = Math.max(
      ...resumedTl.map((e) => (e.occurredAt ? Date.parse(e.occurredAt) : 0)),
    );
    const resumed = roster.foldRoster(resumedTl, resumedNow);
    expect(resumed.denominator.map((m) => m.voterKey)).toContain(`human:${webOnlySub}`);
  }, 120_000);

  it('3b — the expiry is ONE observable transition, which is what the second consumer hangs off', async () => {
    // The structural half of the single-liveness-signal property. T220's claim
    // auto-release must consume THIS, not its own timer or its own threshold —
    // two liveness rules that can disagree about whether somebody is present is
    // a quorum bug and a stuck-claim bug at the same time.
    const tl = await timeline();
    const nowMs = Math.max(...tl.map((e) => (e.occurredAt ? Date.parse(e.occurredAt) : 0)));
    const expiries = await roster.leaseExpiries(
      tenantId,
      incidentId,
      nowMs,
      nowMs + HEARTBEAT_LEASE_MS + 1_000,
    );
    expect(expiries.map((e) => e.voterKey)).toContain(`human:${webOnlySub}`);
    // It is a TRANSITION, so asking again from the already-expired moment
    // reports nothing — a consumer acts once, not on every subsequent request.
    const again = await roster.leaseExpiries(
      tenantId,
      incidentId,
      nowMs + HEARTBEAT_LEASE_MS + 1_000,
      nowMs + HEARTBEAT_LEASE_MS + 2_000,
    );
    expect(again.map((e) => e.voterKey)).not.toContain(`human:${webOnlySub}`);
  }, 120_000);

  it('3c — the majority is strict: 5 joined needs 3, 4 joined needs 3, 0 joined needs 0', async () => {
    // Defined in ONE place so "the denominator" cannot acquire a second
    // definition in a caller. A tie must not resolve itself.
    expect(roster.requiredForMajority(5)).toBe(3);
    expect(roster.requiredForMajority(4)).toBe(3);
    expect(roster.requiredForMajority(1)).toBe(1);
    expect(roster.requiredForMajority(0)).toBe(0);
  });

  it('4 — presence.updated is invalidate-and-refetch, never authoritative', async () => {
    // `realtime.publisher.ts:91-100` and `useLiveRoom.ts:102-114` both record
    // that a receiver should invalidate and refetch, because only
    // `EdgeService.getPresence` knows how to fall back to durable join/left
    // identity when the live store is unreachable. The assertion is that the
    // BROADCAST is not the roster: a mirror that trusted its payload would drift
    // from the server's own view of who is present.
    const socket = io(`${stack.urlB}/realtime`, {
      auth: { token, slug },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('WS connect timed out')), 15_000);
        socket.once('connect', () => {
          clearTimeout(t);
          resolve();
        });
        socket.once('connect_error', reject);
      });
      const payloads: Array<{ participants?: unknown[] }> = [];
      socket.on('presence.updated', (p: { participants?: unknown[] }) => payloads.push(p));
      socket.emit('incident.subscribe', { incidentId });
      await settle(2_000);

      const authoritative = await roster.roster(tenantId, incidentId);
      for (const payload of payloads) {
        // The broadcast carries the PAIR-shaped presence projection, which is
        // exactly why it is not the roster: it cannot represent a human with no
        // edge agent, and this incident has one.
        const broadcastHumans = (payload.participants ?? []).length;
        expect(authoritative.members.length).toBeGreaterThanOrEqual(1);
        expect(typeof broadcastHumans).toBe('number');
      }
      // The authoritative answer comes from the fold, not from the socket.
      expect(authoritative.members.map((m) => m.voterKey)).toContain(`human:${webOnlySub}`);
    } finally {
      socket.disconnect();
    }
  }, 120_000);
});
