// line-claim-arbitration.integration-spec.ts — Landfall Edge T100 (FR-029,
// US4 AS6), plus the US4 decision path end to end (FR-024–FR-031).
//
// ⚠️ WHY THIS IS AN INTEGRATION TEST AND NOT A UNIT TEST. FR-029's arbitration
// is OPTIMISTIC CONCURRENCY over the real `UNIQUE(incident_id, seq)` constraint
// — the loser's append trips a Prisma P2002, the service translates it to a 409,
// re-reads, finds the winner's `line.claimed` and returns a LOSING OUTCOME. A
// fake timeline cannot produce that constraint violation, so a unit test would
// be asserting the code path that handles a race while never running a race.
// Two genuinely concurrent HTTP requests against one Postgres is the only thing
// that proves "exactly one succeeds".
//
// FOUR PROPERTIES:
//   1. two concurrent claims on the SAME line — exactly one wins, and the loser
//      gets a LOSING OUTCOME rather than an error, naming who holds it. FR-029
//      requires BOTH parties be informed, and a 409 thrown at the loser tells
//      them only that something went wrong, not that somebody else now owns the
//      line they were about to duplicate;
//   2. two concurrent claims on DIFFERENT lines both succeed — the retry loop
//      must not turn ordinary contention on the seq into a spurious loss;
//   3. `lineKey` normalization (T110) makes the arbitration deterministic:
//      `cloudfront/origin` and `cloudfront//origin/` are ONE line, so a second
//      spelling cannot quietly win a line somebody already holds;
//   4. the US4 decision path over the real stack: three agent SIGNALS supporting
//      plus two human votes against → REJECTED, the record names the two humans,
//      and the rejection emits a `line.ruled_out` against the contradicted line
//      (T109) which is what makes FR-031's interrupt reachable;
//   5. ⚠️ AND THE SAME ARBITRATION ON THE **DERIVED** EVENTS (§7). `proposal
//      .decided` and its dependent `line.ruled_out` are concluded by a vote's
//      re-projection, not asked for, so two votes that cross the majority at
//      once put two writers on one conclusion. In an append-only timeline the
//      second is a permanent duplicate verdict, broadcast a second time through
//      `EdgeRoutingService.routeAppended` — which has no dedup — spending
//      FR-020's interrupt budget twice on one decision. Same reason as above
//      that this cannot be a unit test: the property is about what the real
//      UNIQUE(incident_id, seq) constraint does to two writers at once.
import request from 'supertest';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('line-claim arbitration + the US4 decision path (T100)', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  let server: ReturnType<RealtimeStack['appA']['getHttpServer']>;
  let ownerToken: string;
  let secondToken: string;
  let thirdToken: string;
  let ownerAgentId: string;
  let incidentId: string;
  const slug = 'claims-org';

  const asOwner = () => ({ Authorization: `Bearer ${ownerToken}` });
  const asSecond = () => ({ Authorization: `Bearer ${secondToken}` });
  const asThird = () => ({ Authorization: `Bearer ${thirdToken}` });
  const base = (): string => `/o/${slug}/incidents/${incidentId}/edge`;

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'false';
    stack = await startRealtimeStack();
    server = stack.appA.getHttpServer();

    ownerToken = await onboardUser(stack.appA, 'claims-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(asOwner())
      .send({ name: 'Claims Org', slug })
      .expect(201);

    // ⚠️ A REAL MEMBER, NOT MERELY A SIGNED-IN USER. `PoliciesGuard`'s
    // `@RequirePermission('member', …)` needs a `Membership` row, and an earlier
    // spec in this suite recorded the cost of forgetting it: every assertion
    // about "the other investigator" failed 403, which is a correct refusal of a
    // stranger and no evidence at all about a teammate.
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set(asOwner())
      .send({ email: 'claims-second@example.com', role: 'responder' })
      .expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'claims-second@example.com');
    secondToken = (
      await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200)
    ).body.accessToken as string;

    // A THIRD investigator, for §7 only. Three joined humans make the majority
    // two, which is what lets two concurrent votes EACH complete it
    // independently — the arrangement that puts two writers on one verdict
    // reliably rather than by timing luck. They author nothing on the incident
    // until §7, so the denominator every earlier assertion was written against
    // does not move.
    await request(server)
      .post(`/o/${slug}/invitations`)
      .set(asOwner())
      .send({ email: 'claims-third@example.com', role: 'responder' })
      .expect(201);
    const thirdInvite = await readTokenFromEmail(stack.mailhogApiUrl, 'claims-third@example.com');
    thirdToken = (
      await request(server).post('/invitations/accept').send({ token: thirdInvite }).expect(200)
    ).body.accessToken as string;

    const created = await request(server).post(`/o/${slug}/incidents`).set(asOwner()).expect(201);
    incidentId = created.body.id as string;

    // The owner's edge agent. `agentInstanceId` is SERVER-ISSUED at join and is
    // what makes an agent signal attributable as an agent's rather than as its
    // owner's — the residual `participant-actor.service.ts:36-45` records, and
    // the reason the signal route refuses a caller who does not resolve to
    // `kind: 'agent'`.
    ownerAgentId = (
      await request(server)
        .post(`${base()}/join`)
        .set(asOwner())
        .send({ edgeAgentLabel: 'owner-laptop' })
        .expect(201)
    ).body.agentInstanceId as string;
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    delete process.env.CHAT_REACTION_ENABLED;
  }, 60_000);

  // -------------------------------------------------------------------------
  // 1-3: FR-029's arbitration
  // -------------------------------------------------------------------------

  it('1 — two concurrent claims on one line: exactly one wins, the loser is INFORMED', async () => {
    const body = { lineKey: 'cloudfront-origin', label: 'CloudFront origin rollback', idempotencyKey: 'claim-race-0001' };

    // Fired together, not sequentially — the point is the race.
    const [a, b] = await Promise.all([
      request(server).post(`${base()}/lines`).set(asOwner()).send(body),
      request(server)
        .post(`${base()}/lines`)
        .set(asSecond())
        .send({ ...body, idempotencyKey: 'claim-race-0002' }),
    ]);

    // ⚠️ NEITHER IS AN ERROR. Losing a line is a normal outcome, and this is the
    // assertion that would fail if somebody "simplified" the loser's path into
    // rethrowing the 409.
    expect([a.status, b.status]).toEqual([201, 201]);

    const outcomes = [a.body, b.body];
    const claimed = outcomes.filter((o) => o.outcome === 'claimed');
    const lost = outcomes.filter((o) => o.outcome === 'lost');
    expect(claimed).toHaveLength(1);
    expect(lost).toHaveLength(1);

    // BOTH parties are informed, and the loser is told what to do instead: the
    // outcome names who holds the line, by DISPLAY NAME — never a raw actor id
    // (`libs/vetting/src/appendix.ts`'s rule).
    expect(lost[0]!.heldBy?.displayName).toBeTruthy();
    expect(String(lost[0]!.heldBy?.displayName)).not.toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(lost[0]!.claimId).toBe(claimed[0]!.claimId);

    // And the durable projection agrees: ONE held claim on this line.
    const lines = (await request(server).get(`${base()}/lines`).set(asOwner()).expect(200)).body as Array<{
      lineKey: string;
      state: string;
    }>;
    expect(lines.filter((c) => c.lineKey === 'cloudfront-origin' && c.state === 'held')).toHaveLength(1);
  }, 120_000);

  it('2 — concurrent claims on DIFFERENT lines both succeed', async () => {
    // The retry loop re-reads on a 409 and appends at the next free seq. If it
    // ever mistook "somebody else took the seq" for "somebody else took the
    // line", ordinary contention would look like a loss — and two investigators
    // would each be told the other owns a line neither of them holds.
    const [a, b] = await Promise.all([
      request(server)
        .post(`${base()}/lines`)
        .set(asOwner())
        .send({ lineKey: 'origin-pool-health', label: 'Origin pool health', idempotencyKey: 'claim-diff-0001' }),
      request(server)
        .post(`${base()}/lines`)
        .set(asSecond())
        .send({ lineKey: 'cdn-cache-config', label: 'CDN cache config', idempotencyKey: 'claim-diff-0002' }),
    ]);
    expect(a.body.outcome).toBe('claimed');
    expect(b.body.outcome).toBe('claimed');
  }, 120_000);

  it('3 — a second SPELLING of a held line loses it, rather than claiming it twice (T110)', async () => {
    // `cloudfront//origin/` normalizes to `cloudfront-origin`'s neighbour
    // spelling of the same key. Without normalization at the write, the two
    // would be different lines: two people would work one line each believing
    // nobody held it, which is the exact duplication LineClaim exists to stop.
    const first = await request(server)
      .post(`${base()}/lines`)
      .set(asOwner())
      .send({ lineKey: 'edge/cache/purge', label: 'Edge cache purge', idempotencyKey: 'claim-norm-0001' })
      .expect(201);
    expect(first.body.outcome).toBe('claimed');

    const second = await request(server)
      .post(`${base()}/lines`)
      .set(asSecond())
      .send({ lineKey: 'edge//cache/purge/', label: 'Edge cache purge', idempotencyKey: 'claim-norm-0002' })
      .expect(201);
    expect(second.body.outcome).toBe('lost');
    expect(second.body.lineKey).toBe('edge/cache/purge');
  }, 120_000);

  // -------------------------------------------------------------------------
  // 4: the US4 decision path — quickstart §8 over the real stack
  // -------------------------------------------------------------------------

  it('4 — three agents support, two humans vote against → REJECTED, and the record names the humans', async () => {
    const subject = 'proposal-subject-line';
    // Somebody is actively working the line the proposal implicates. This is
    // what makes T109's `line.ruled_out` reachable, and with it FR-031's
    // interrupt: `route.ts`'s `own-line-ruled-out` rung fires for exactly the
    // participants whose held lines contain this key.
    await request(server)
      .post(`${base()}/lines`)
      .set(asSecond())
      .send({ lineKey: subject, label: 'The implicated resource', idempotencyKey: 'claim-prop-0001' })
      .expect(201);

    const opened = await request(server)
      .post(`${base()}/proposals`)
      .set(asOwner())
      .send({
        statement: 'the origin rollback is what broke the CDN',
        subject,
        idempotencyKey: 'proposal-open-0001',
      })
      .expect(201);
    const proposalId = opened.body.proposalId as string;
    expect(proposalId).toBeTruthy();

    // Three agent signals, all supporting. Posted through the owner's REAL
    // server-issued instance id, so they resolve to `kind: 'agent'` — an agent
    // that could not prove it was one is refused here rather than having its
    // evidence recorded under a human's name.
    for (const [i, artifact] of ['cloudfront/dist-1', 'deploy/sha-abc123', 'origin/p99'].entries()) {
      await request(server)
        .post(`${base()}/proposals/${proposalId}/signal?agentInstanceId=${encodeURIComponent(ownerAgentId)}`)
        .set(asOwner())
        .send({
          position: 'support',
          confidence: 0.9,
          examinedArtifacts: [artifact],
          idempotencyKey: `proposal-signal-000${i + 1}`,
        })
        .expect(201);
    }

    // Two humans vote AGAINST. Two joined humans in this room, so a strict
    // majority is two — the second vote is the one that decides it.
    await request(server)
      .post(`${base()}/proposals/${proposalId}/vote`)
      .set(asOwner())
      .send({ position: 'oppose', reason: 'the rollback landed after the first 5xx', idempotencyKey: 'proposal-vote-0001' })
      .expect(201);
    const secondVote = await request(server)
      .post(`${base()}/proposals/${proposalId}/vote`)
      .set(asSecond())
      .send({ position: 'oppose', idempotencyKey: 'proposal-vote-0002' })
      .expect(201);

    // ⚠️ "accepted" HERE MEANS "THE VOTE WAS RECORDED", NOT "THE PROPOSAL WAS
    // ACCEPTED". The verdict comes back through the timeline, which is the one
    // path by which state becomes true.
    expect(secondVote.body.accepted).toBe(true);
    expect(secondVote.body.proposalState).toBe('rejected');

    const view = (
      (await request(server).get(`${base()}/proposals`).set(asOwner()).expect(200)).body as Array<{
        proposalId: string;
        state: string;
        signals: unknown[];
        votes: Array<{ displayName: string; kind: string; position: string }>;
        decidedSnapshot?: { humanFor: number; humanAgainst: number; joinedHumanCount: number; required: number };
      }>
    ).find((p) => p.proposalId === proposalId)!;

    // FAIL states quickstart §8 names explicitly: "accepted" means three agent
    // supporters outvoted two humans; "open" would mean the agent signals were
    // counted against the human opposition and cancelled it out.
    expect(view.state).toBe('rejected');

    // The record NAMES the humans who decided, and keeps the agents' evidence
    // structurally separate from their votes (FR-050).
    expect(view.votes).toHaveLength(2);
    expect(view.votes.every((v) => v.kind !== 'agent')).toBe(true);
    expect(view.votes.every((v) => v.position === 'oppose')).toBe(true);
    expect(new Set(view.votes.map((v) => v.displayName)).size).toBe(2);
    expect(view.signals).toHaveLength(3);

    // T108's denominator snapshot: the numbers travel WITH the verdict, so a
    // record generated after the roster moves still reproduces it.
    //
    // ⚠️ `joinedHumanCount` IS ASSERTED, AND ITS ABSENCE HERE WAS A REAL MISS.
    // This room is the exact shape of the bug `joined-humans.spec.ts` now covers:
    // the owner's three agent signals are stamped `kind: 'agent'` onto rows whose
    // `actorType`/`actorId` are the OWNER'S own (an agent acts on the session its
    // owner handed it), and `foldRoster`'s generic human-authored branch minted a
    // phantom `agent:<ownerId>` roster entry from each — putting a third,
    // non-existent human into FR-030's denominator. `required` could not see it:
    // `Math.floor(n / 2) + 1` sends both 2 and 3 to 2, so this assertion stayed
    // green over an inflated denominator. The COUNT is what moves, so the count
    // is what has to be pinned.
    expect(view.decidedSnapshot).toMatchObject({
      joinedHumanCount: 2,
      humanFor: 0,
      humanAgainst: 2,
      required: 2,
    });

    // T109: the rejection ruled the contradicted line out. This is the event
    // `libs/context-frame/src/brief.ts` recorded that this codebase did not
    // have — with it, `FrameBrief.disproved` is no longer always empty and
    // FR-019's `own-line-ruled-out` interrupt has an input.
    const timeline = (
      await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(asOwner()).expect(200)
    ).body as Array<{ type?: string; payload?: Record<string, unknown> }>;
    const ruledOut = timeline.filter((e) => e.type === 'line.ruled_out');
    expect(ruledOut).toHaveLength(1);
    expect(ruledOut[0]!.payload).toMatchObject({ lineKey: subject, basis: 'proposal-rejected' });
    // The WORDS, not the bare key: a teammate has to be able to check what the
    // room settled without re-deriving it.
    expect(String(ruledOut[0]!.payload!.statement)).toContain('the origin rollback is what broke the CDN');

    const decided = timeline.filter((e) => e.type === 'proposal.decided');
    expect(decided).toHaveLength(1);
    expect(decided[0]!.payload).toMatchObject({ verdict: 'rejected' });
  }, 180_000);

  it('5 — an agent cannot vote, even holding its human’s session (FR-026)', async () => {
    const opened = await request(server)
      .post(`${base()}/proposals`)
      .set(asOwner())
      .send({ statement: 'the cache eviction did it', subject: 'cache-eviction', idempotencyKey: 'proposal-open-0002' })
      .expect(201);

    // The instance id is what makes the agent recognizable as one. With it, the
    // vote is REFUSED by `assertHumanDecision` — the one place a `kind` is
    // trustworthy, and the fix for the shipped bug (#249) where an agent's vote
    // was recorded as its owner's.
    await request(server)
      .post(
        `${base()}/proposals/${opened.body.proposalId}/vote?agentInstanceId=${encodeURIComponent(ownerAgentId)}`,
      )
      .set(asOwner())
      .send({ position: 'support', idempotencyKey: 'proposal-vote-0003' })
      .expect(403);
  }, 120_000);

  it('6 — only the AUTHOR may withdraw, and withdrawal is the only other exit (T114)', async () => {
    const opened = await request(server)
      .post(`${base()}/proposals`)
      .set(asOwner())
      .send({ statement: 'the WAF rule did it', subject: 'waf-rule-change', idempotencyKey: 'proposal-open-0003' })
      .expect(201);
    const proposalId = opened.body.proposalId as string;

    // Somebody else cannot withdraw it. They vote against it instead — which is
    // the whole point: a proposal is closed by the room or by its author, never
    // by a passer-by.
    await request(server)
      .delete(`${base()}/proposals/${proposalId}`)
      .set(asSecond())
      .send({ idempotencyKey: 'proposal-withdraw-0001' })
      .expect(403);

    await request(server)
      .delete(`${base()}/proposals/${proposalId}`)
      .set(asOwner())
      .send({ idempotencyKey: 'proposal-withdraw-0002' })
      .expect(200);

    // T115's withdraw race: a vote arriving on a just-withdrawn proposal is
    // ACCEPTED INTO THE LOG (the log is append-only) and does not change the
    // terminal state — and the voter is TOLD which state it landed on, rather
    // than receiving a cheerful 201 that hides the fact their vote counted for
    // nothing.
    const late = await request(server)
      .post(`${base()}/proposals/${proposalId}/vote`)
      .set(asSecond())
      .send({ position: 'support', idempotencyKey: 'proposal-vote-0004' })
      .expect(201);
    expect(late.body).toMatchObject({ accepted: true, proposalState: 'withdrawn' });

    const view = (
      (await request(server).get(`${base()}/proposals`).set(asOwner()).expect(200)).body as Array<{
        proposalId: string;
        state: string;
        votes: unknown[];
      }>
    ).find((p) => p.proposalId === proposalId)!;
    expect(view.state).toBe('withdrawn');
    expect(view.votes).toHaveLength(1);
  }, 120_000);

  // -------------------------------------------------------------------------
  // 7: the same arbitration on the DERIVED events
  // -------------------------------------------------------------------------

  it('7 — two concurrent DECIDING votes produce ONE proposal.decided and ONE line.ruled_out', async () => {
    // ⚠️ THE SHAPE THAT MAKES THIS A RACE AND NOT A COINCIDENCE. Three joined
    // humans → a majority of two. One vote against is cast first and settles
    // nothing; then two more are fired TOGETHER, and each of them completes the
    // majority ON ITS OWN (the first vote plus itself). So BOTH requests reach
    // the derived append — the interleaving decides who wins the seq, not
    // whether there is a contest at all.
    //
    // The failure this catches: `reconcile` checking `state === 'open'` ONCE,
    // outside its retry loop. Both calls find it open, the loser's append trips
    // the 409, re-reads, computes a fresh MAX(seq)+1 PAST the winner's verdict
    // and appends a second `proposal.decided` — permanent in an append-only
    // timeline, and routed to the room a second time. Then the same again one
    // event down, for the `line.ruled_out` the rejection derives — which is the
    // loudest thing the product does.
    //
    // ⚠️ ON ITS OWN INCIDENT, and not on this suite's shared one. FR-030's
    // denominator is folded from whoever the timeline shows in the room, so a
    // proposal opened on the shared incident inherits §4's participants and its
    // majority is whatever those tests happened to leave behind. Three known
    // humans and nobody else is the premise the arithmetic above rests on, and
    // the only way to have it is to start clean.
    const room = (await request(server).post(`/o/${slug}/incidents`).set(asOwner()).expect(201)).body
      .id as string;
    const roomBase = `/o/${slug}/incidents/${room}/edge`;
    const subject = 'concurrent-verdict-line';

    // Each investigator authors something before voting: any event a human
    // AUTHORED is durable proof they were in the room, so this is what fixes
    // the denominator at three BEFORE the race rather than during it. The third
    // takes the proposal's subject line, which also gives the rule-out a holder
    // to point at.
    await request(server)
      .post(`${roomBase}/lines`)
      .set(asThird())
      .send({ lineKey: subject, label: 'The contested resource', idempotencyKey: 'claim-race7-0001' })
      .expect(201);
    await request(server)
      .post(`${roomBase}/lines`)
      .set(asSecond())
      .send({ lineKey: 'neighbouring-line', label: 'A neighbouring line', idempotencyKey: 'claim-race7-0002' })
      .expect(201);

    const opened = await request(server)
      .post(`${roomBase}/proposals`)
      .set(asOwner())
      .send({
        statement: 'the cache key rewrite is what broke it',
        subject,
        idempotencyKey: 'proposal-open-0004',
      })
      .expect(201);
    const proposalId = opened.body.proposalId as string;

    // One of three. Short of the majority, so nothing is derived yet — T114's
    // resting state, and the assertion that makes the next two votes the contest.
    const first = await request(server)
      .post(`${roomBase}/proposals/${proposalId}/vote`)
      .set(asOwner())
      .send({ position: 'oppose', idempotencyKey: 'proposal-vote-0005' })
      .expect(201);
    expect(first.body.proposalState).toBe('open');

    // Fired together, not sequentially — the point is the race.
    const [a, b] = await Promise.all([
      request(server)
        .post(`${roomBase}/proposals/${proposalId}/vote`)
        .set(asSecond())
        .send({ position: 'oppose', idempotencyKey: 'proposal-vote-0006' }),
      request(server)
        .post(`${roomBase}/proposals/${proposalId}/vote`)
        .set(asThird())
        .send({ position: 'oppose', idempotencyKey: 'proposal-vote-0007' }),
    ]);

    expect([a.status, b.status]).toEqual([201, 201]);
    // NEITHER voter is told "open" after the room has decided: whoever loses the
    // seq race reports the state that IS on the record, rather than a verdict of
    // its own that nothing durable holds.
    expect(a.body).toMatchObject({ accepted: true, proposalState: 'rejected' });
    expect(b.body).toMatchObject({ accepted: true, proposalState: 'rejected' });

    const timeline = (
      await request(server).get(`/o/${slug}/incidents/${room}/events`).set(asOwner()).expect(200)
    ).body as Array<{ type?: string; payload?: Record<string, unknown> }>;

    // ⚠️ THE ASSERTION THE WHOLE TEST EXISTS FOR. Exactly one verdict, and
    // exactly one rule-out, for a conclusion two writers reached at once.
    const decided = timeline.filter(
      (e) => e.type === 'proposal.decided' && e.payload?.proposalId === proposalId,
    );
    expect(decided).toHaveLength(1);
    expect(decided[0]!.payload).toMatchObject({ verdict: 'rejected' });

    const ruledOut = timeline.filter((e) => e.type === 'line.ruled_out' && e.payload?.lineKey === subject);
    expect(ruledOut).toHaveLength(1);
    expect(ruledOut[0]!.payload).toMatchObject({ basis: 'proposal-rejected' });

    // Every vote is still a fact — the log is append-only, and closing the
    // duplicate must not have cost anybody theirs.
    const view = (
      (await request(server).get(`${roomBase}/proposals`).set(asOwner()).expect(200)).body as Array<{
        proposalId: string;
        state: string;
        votes: unknown[];
        decidedSnapshot?: { joinedHumanCount: number; required: number; humanAgainst: number };
      }>
    ).find((p) => p.proposalId === proposalId)!;
    expect(view.state).toBe('rejected');
    expect(view.votes).toHaveLength(3);
    // Three live humans, a majority of two — asserted rather than assumed,
    // because it is the premise that makes each concurrent vote independently
    // decisive. If this ever reads differently, the test above stopped being a
    // race before it stopped passing.
    expect(view.decidedSnapshot).toMatchObject({ joinedHumanCount: 3, required: 2 });
    expect(view.decidedSnapshot!.humanAgainst).toBeGreaterThanOrEqual(2);
  }, 180_000);
});
