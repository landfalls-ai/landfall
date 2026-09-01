// proposals.spec.ts — the DERIVED half of US4 (Landfall Edge T107/T108/T109),
// and specifically the property that makes it safe to run twice at once.
//
// ⚠️ THE ONE THIS FILE EXISTS FOR: `proposal.decided` and its dependent
// `line.ruled_out` are DERIVED — nobody asks for them, a vote's re-projection
// concludes them — so two votes that cross the majority at the same moment put
// two writers on the same conclusion. In an append-only timeline the second one
// is not a harmless retry: it is a permanent duplicate verdict, and
// `EdgeRoutingService.routeAppended` (which has no dedup of its own) spends
// FR-020's interrupt budget on it a second time. The rule is the one
// `LineClaimsService.ruleOutImpl` and `ProvisionalSweepService
// .archiveIfUncorroborated` already follow: RE-CHECK THE PRECONDITION INSIDE THE
// RETRY LOOP, against the same read that produced `expectedSeq`.
//
// A FAKE TIMELINE, NOT A DATABASE — `line-claims.spec.ts`'s harness and its
// reasoning verbatim. `IncidentsService.appendEvent`/`appendSystemEvent` write
// `expectedSeq` VERBATIM and a seq already taken trips `UNIQUE(incident_id,
// seq)` as a `ConflictException`; twenty lines reproduce that contract, and
// reproducing it is what makes the race DETERMINISTIC instead of a matter of
// timing luck. The end-to-end version of the same property, over real Postgres
// and two genuinely concurrent HTTP requests, is
// `test/integration/line-claim-arbitration.integration-spec.ts` §7.
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { LINE_EVENT_TYPES } from '@landfall/edge-consolidation';
import { PROPOSAL_EVENT_TYPES, type ActorRef } from '@landfall/vetting';

import { ProposalsService } from './proposals.service';
import type { JoinedHumansService } from './joined-humans.service';
import type { ParticipantActorService } from '../vetting/participant-actor.service';
import type { IncidentsService } from '../incidents/incidents.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';
const RAE: ActorRef = {
  humanActorId: '0199a0f0-0000-7000-8000-0000000000bb',
  agentInstanceId: '',
  displayName: 'Rae',
  kind: 'member',
};
const SAM: ActorRef = {
  humanActorId: '0199a0f0-0000-7000-8000-0000000000cc',
  agentInstanceId: '',
  displayName: 'Sam',
  kind: 'member',
};

interface FakeEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

/**
 * An append-only timeline with the SAME optimistic-concurrency contract
 * `IncidentsService` has: `expectedSeq` is written verbatim, and a seq already
 * taken is a `ConflictException`.
 */
class FakeTimeline {
  readonly events: FakeEvent[] = [];
  private readonly hooks = new Map<string, () => void>();

  /** Fire `hook` ONCE, immediately before the next append of `type` — the seam
   * a test uses to make another writer win the race at an exact point.
   * `line-claims.spec.ts`'s `beforeNextAppend`, keyed by type because the
   * append under test here is the THIRD one a vote performs, not the first. */
  armBefore(type: string, hook: () => void): void {
    this.hooks.set(type, hook);
  }

  /** The next free seq, computed the way every writer in the codebase computes
   * it: MAX + 1 of what is COMMITTED. */
  nextSeq(): number {
    return this.events.length ? Math.max(...this.events.map((e) => e.seq)) + 1 : 0;
  }

  /** Another node's committed event, landing at the seq the writer under test
   * was about to use. */
  push(type: string, payload: Record<string, unknown>): FakeEvent {
    const event = { seq: this.nextSeq(), type, payload };
    this.events.push(event);
    return event;
  }

  ofType(type: string): FakeEvent[] {
    return this.events.filter((e) => e.type === type);
  }

  asIncidents(): IncidentsService {
    const write = (dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }): FakeEvent => {
      const hook = this.hooks.get(dto.type);
      if (hook) {
        this.hooks.delete(dto.type);
        hook();
      }
      if (this.events.some((e) => e.seq === dto.expectedSeq)) {
        throw new ConflictException('expectedSeq stale, retry');
      }
      const event = { seq: dto.expectedSeq, type: dto.type, payload: dto.payload };
      this.events.push(event);
      return event;
    };

    return {
      getTimeline: async () =>
        this.events.map((e) => ({
          seq: e.seq,
          type: e.type,
          payload: e.payload,
          occurredAt: '2026-08-31T14:00:00.000Z',
        })),
      resolveTenantId: async () => 'tenant-1',
      appendEvent: async (
        _slug: string,
        _incidentId: string,
        dto: { type: string; expectedSeq: number; payload: Record<string, unknown> },
      ) => write(dto),
      appendSystemEvent: async (
        _slug: string,
        _incidentId: string,
        dto: { type: string; expectedSeq: number; payload: Record<string, unknown> },
      ) => write(dto),
    } as unknown as IncidentsService;
  }
}

/** `joinedHumanCount` humans in the room, all with a live lease. Only the SIZE
 * of the denominator reaches `decideProposal`, so that is all this fakes. */
function makeService(timeline: FakeTimeline, joinedHumanCount = 2): ProposalsService {
  const joinedHumans = {
    roster: async () => ({
      members: [],
      denominator: Array.from({ length: joinedHumanCount }, (_, i) => ({ voterKey: `human:${i}` })),
      asOfMs: 0,
    }),
  } as unknown as JoinedHumansService;
  // FR-026's one enforcement point, faked with its real rule rather than a
  // no-op: a stub that let an agent through would make every test below a test
  // of a surface that does not exist.
  const actors = {
    assertHumanDecision: (actor: ActorRef, what: string) => {
      if (actor.kind === 'agent') {
        throw new ForbiddenException(`${what} is a human decision`);
      }
    },
  } as unknown as ParticipantActorService;
  return new ProposalsService(timeline.asIncidents(), joinedHumans, actors);
}

/** What another node writes when it reaches the same verdict at the same
 * moment. Built here so the test's "competing writer" is a real event the fold
 * accepts, not a marker only this test understands. */
function competingVerdict(proposalId: string, verdict: 'accepted' | 'rejected'): Record<string, unknown> {
  return {
    proposalId,
    verdict,
    subject: 'cloudfront/origin',
    statement: 'the origin rollback broke the CDN',
    snapshot: { joinedHumanCount: 2, required: 2, humanFor: verdict === 'accepted' ? 2 : 0, humanAgainst: verdict === 'rejected' ? 2 : 0, voterKeys: [] },
    at: '2026-08-31T14:00:01.000Z',
  };
}

async function openAndCross(
  service: ProposalsService,
  subject = 'cloudfront/origin',
): Promise<string> {
  const opened = await service.open(SLUG, INCIDENT, RAE, {
    statement: 'the origin rollback broke the CDN',
    subject,
  });
  return opened.proposalId;
}

describe('ProposalsService — the derived verdict (T107/T108)', () => {
  it('appends exactly one proposal.decided when the majority is reached, carrying the snapshot', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);

    // One of two humans: short of the majority, so nothing is derived yet. That
    // is T114's resting state, not a stalled one.
    const first = await service.vote(SLUG, INCIDENT, RAE, proposalId, { position: 'support' });
    expect(first.proposalState).toBe('open');
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.decided)).toHaveLength(0);

    const second = await service.vote(SLUG, INCIDENT, SAM, proposalId, { position: 'support' });
    expect(second.proposalState).toBe('accepted');

    const decided = timeline.ofType(PROPOSAL_EVENT_TYPES.decided);
    expect(decided).toHaveLength(1);
    // T108 — the numbers that produced the verdict travel WITH it, so a record
    // generated after the roster moves still reproduces it.
    expect(decided[0]!.payload.snapshot).toMatchObject({ joinedHumanCount: 2, required: 2, humanFor: 2 });
  });

  it('does not append a SECOND proposal.decided when another writer reaches the verdict first', async () => {
    // ⚠️ THE REGRESSION. Two votes crossing the majority at once put two
    // `reconcile` calls on the same conclusion. Before the guard moved inside
    // the retry loop, the loser's append tripped the 409, re-read, computed a
    // fresh MAX(seq)+1 PAST the winner's verdict and appended a duplicate —
    // permanent, and broadcast a second time through
    // `EdgeRoutingService.routeAppended`.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);
    await service.vote(SLUG, INCIDENT, RAE, proposalId, { position: 'support' });

    // The other node commits its verdict in the gap between this vote's
    // re-projection and its append — at exactly the seq this one was about to
    // use, which is the only ordering the real constraint permits.
    timeline.armBefore(PROPOSAL_EVENT_TYPES.decided, () => {
      timeline.push(PROPOSAL_EVENT_TYPES.decided, competingVerdict(proposalId, 'accepted'));
    });

    const outcome = await service.vote(SLUG, INCIDENT, SAM, proposalId, { position: 'support' });

    // ONE verdict on the record.
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.decided)).toHaveLength(1);
    // The vote itself still landed — it is a fact and the log keeps it.
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.voted)).toHaveLength(2);
    // And the voter is told the state that IS on the record, not this call's
    // own recomputed verdict.
    expect(outcome).toMatchObject({ accepted: true, proposalState: 'accepted' });
  });

  it('does not append a SECOND line.ruled_out when another writer rules the line out first', async () => {
    // The same race one derived event further down: a rejection rules its
    // subject line out (T109), and `line.ruled_out` is the LOUDEST event in the
    // product — it fires `route.ts`'s `own-line-ruled-out` rung. A duplicate is
    // not a blemish on the log; it interrupts everyone holding that line twice
    // for one conclusion.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);
    await service.vote(SLUG, INCIDENT, RAE, proposalId, { position: 'oppose' });

    timeline.armBefore(LINE_EVENT_TYPES.ruledOut, () => {
      timeline.push(LINE_EVENT_TYPES.ruledOut, {
        lineKey: 'cloudfront/origin',
        statement: 'The room voted against this: the origin rollback broke the CDN',
        basis: 'proposal-rejected',
        displayName: '2 of 2 investigators',
        kind: 'system',
        proposalId,
        at: '2026-08-31T14:00:01.000Z',
      });
    });

    const outcome = await service.vote(SLUG, INCIDENT, SAM, proposalId, { position: 'oppose' });

    expect(outcome.proposalState).toBe('rejected');
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.decided)).toHaveLength(1);
    expect(timeline.ofType(LINE_EVENT_TYPES.ruledOut)).toHaveLength(1);
  });

  it('rules the subject line out once, in the ROOM’s name and not a voter’s', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);
    await service.vote(SLUG, INCIDENT, RAE, proposalId, { position: 'oppose' });
    await service.vote(SLUG, INCIDENT, SAM, proposalId, { position: 'oppose' });

    const ruledOut = timeline.ofType(LINE_EVENT_TYPES.ruledOut);
    expect(ruledOut).toHaveLength(1);
    expect(ruledOut[0]!.payload).toMatchObject({
      lineKey: 'cloudfront/origin',
      basis: 'proposal-rejected',
      kind: 'system',
    });
    // Naming one of the two opposers would credit a room decision to a person.
    expect(ruledOut[0]!.payload.displayName).toBe('2 of 2 investigators');
    expect(String(ruledOut[0]!.payload.statement)).toContain('the origin rollback broke the CDN');
  });

  it('records a late vote on a decided proposal and TELLS the voter it landed there (T115)', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);
    await service.vote(SLUG, INCIDENT, RAE, proposalId, { position: 'support' });
    await service.vote(SLUG, INCIDENT, SAM, proposalId, { position: 'support' });

    const late = await service.vote(SLUG, INCIDENT, SAM, proposalId, { position: 'oppose' });

    // The log is append-only, so the vote is a fact and is kept as one — but a
    // decided proposal is not re-decided, and the voter is told so rather than
    // receiving a cheerful 201 that hides it.
    expect(late).toMatchObject({ accepted: true, proposalState: 'accepted' });
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.voted)).toHaveLength(3);
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.decided)).toHaveLength(1);
  });

  it('never derives a verdict from an AGENT’s position (FR-025/FR-026)', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);
    await service.vote(SLUG, INCIDENT, RAE, proposalId, { position: 'support' });

    // The agent's evidence is a `proposal.signal` — a different event type the
    // tally never folds — and it cannot vote at all.
    await service.signal(SLUG, INCIDENT, { ...SAM, agentInstanceId: 'agent-1', kind: 'agent' }, proposalId, {
      position: 'support',
      confidence: 0.9,
      examinedArtifacts: ['cloudfront/dist-1'],
    });
    await expect(
      service.vote(SLUG, INCIDENT, { ...SAM, agentInstanceId: 'agent-1', kind: 'agent' }, proposalId, {
        position: 'support',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // One human supporter of two required: still open, with the agent's
    // evidence beside the votes rather than in them.
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.decided)).toHaveLength(0);
    expect(timeline.ofType(PROPOSAL_EVENT_TYPES.signal)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// FR-009's ruleset on the STORED event, not on a view of it
// ---------------------------------------------------------------------------
//
// ⚠️ THE ASSERTION IS ON `timeline.events`, WHICH IS THE WHOLE POINT. The
// post-incident record already redacts at view/export time (T187,
// `test/integration/postmortem-redaction.integration-spec.ts`), so a test that
// only read the record would pass for an implementation that stores the raw
// credential and hides it later — and that implementation is wrong here.
// `proposal.opened` and `proposal.voted` go onto an APPEND-ONLY timeline and are
// broadcast live to every current participant through
// `EdgeRoutingService.routeAppended`: a password pasted into a vote reason while
// somebody explains their position has already reached the whole room before
// anybody opens a postmortem, and it can never be taken back out.
//
// The Edge daemon redacts these same fields before they touch its spool
// (`apps/edge/src/daemon/ipc/write-verbs.ts` rule 4). This is the server half —
// the one that covers the browser, the chat bridge, and any caller that is not
// Landfall Edge, per `libs/artifacts/src/policy.ts`'s "the client pre-checks
// with the same policy, but the SERVER is the source of truth".
describe('ProposalsService — FR-009 on stored free text', () => {
  /** `postmortem-redaction.integration-spec.ts`'s corpus, in shape. Fake
   * values; nothing here is or has ever been a live credential. */
  const FAKE_PG_URL = 'postgres://svc:hunter2CorrectHorse@db.internal:5432/orders';
  const FAKE_ASSIGNMENT = 'api_secret=7f3a9c1e5b2d8046';
  const FAKE_AWS_KEY = 'AKIAIOSFODNN7EXAMPLE';

  it('redacts a PROPOSAL STATEMENT in the stored proposal.opened event', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);

    await service.open(SLUG, INCIDENT, RAE, {
      statement: `the worker reads ${FAKE_ASSIGNMENT} from its env and 500s`,
      subject: 'checkout-api',
    });

    const opened = timeline.ofType(PROPOSAL_EVENT_TYPES.opened)[0]!;
    expect(JSON.stringify(opened.payload)).not.toContain('7f3a9c1e5b2d8046');
    expect(String(opened.payload.statement)).toContain('[redacted]');
    // Legible, not blanked: the room still reads what is being proposed.
    expect(String(opened.payload.statement)).toContain('the worker reads');
    // ⚠️ AND THE SUBJECT IS UNTOUCHED — it is the identifier FR-031's targeting
    // matches against held lines by exact equality after normalization.
    expect(opened.payload.subject).toBe('checkout-api');
  });

  it('redacts a VOTE REASON in the stored proposal.voted event', async () => {
    // The finding this exists for, stated as a scenario: a responder pastes a
    // connection string out of their terminal while explaining why they are
    // voting against, and every current participant sees the password live.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);

    await service.vote(SLUG, INCIDENT, RAE, proposalId, {
      position: 'oppose',
      reason: `the replica is fine — I checked ${FAKE_PG_URL}`,
    });

    const voted = timeline.ofType(PROPOSAL_EVENT_TYPES.voted)[0]!;
    expect(JSON.stringify(voted.payload)).not.toContain('hunter2CorrectHorse');
    expect(String(voted.payload.reason)).toContain('[redacted]');
    expect(String(voted.payload.reason)).toContain('the replica is fine');
    // The vote itself is unaffected — this removes a value, it does not change
    // a position.
    expect(voted.payload.position).toBe('oppose');
  });

  it('redacts an AGENT SIGNAL REASON in the stored proposal.signal event', async () => {
    // An agent's prose is redacted on the same terms a human's is: it is the
    // agent's own output, produced from tool results on somebody's laptop,
    // which is exactly where a cloud key comes from.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);

    await service.signal(SLUG, INCIDENT, { ...SAM, agentInstanceId: 'agent-1', kind: 'agent' }, proposalId, {
      position: 'support',
      confidence: 0.9,
      examinedArtifacts: ['cloudfront/dist-1'],
      reason: `the role used ${FAKE_AWS_KEY} at 14:02`,
    });

    const signal = timeline.ofType(PROPOSAL_EVENT_TYPES.signal)[0]!;
    expect(JSON.stringify(signal.payload)).not.toContain(FAKE_AWS_KEY);
    expect(String(signal.payload.reason)).toContain('[redacted]');
    // `examinedArtifacts` are bare identifiers, kept as provenance a human can
    // check — untouched, like every other addressing field.
    expect(signal.payload.examinedArtifacts).toEqual(['cloudfront/dist-1']);
  });

  it('carries the redaction into the DERIVED rule-out, with no second pass', async () => {
    // `ruleOutFromRejection` composes its statement from the stored
    // `proposal.opened`, which this service already redacted on the way in — so
    // the loudest event in the product (FR-019's `own-line-ruled-out` interrupt)
    // inherits the removal rather than re-deriving it from a raw value that no
    // longer exists anywhere.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const opened = await service.open(SLUG, INCIDENT, RAE, {
      statement: `rolling back because ${FAKE_ASSIGNMENT} leaked into the config`,
      subject: 'cloudfront/origin',
    });
    await service.vote(SLUG, INCIDENT, RAE, opened.proposalId, { position: 'oppose' });
    await service.vote(SLUG, INCIDENT, SAM, opened.proposalId, { position: 'oppose' });

    const ruledOut = timeline.ofType(LINE_EVENT_TYPES.ruledOut);
    expect(ruledOut).toHaveLength(1);
    expect(JSON.stringify(ruledOut[0]!.payload)).not.toContain('7f3a9c1e5b2d8046');
    // Every event on the timeline, not just the one under test — an append-only
    // log leaks from whichever event forgot.
    expect(JSON.stringify(timeline.events)).not.toContain('7f3a9c1e5b2d8046');
  });

  it('leaves a clean proposal byte-identical — redaction is not a rewrite', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    await service.open(SLUG, INCIDENT, RAE, {
      statement: 'the origin rollback broke the CDN — 5xx started 14:02',
      subject: 'cloudfront/origin',
    });
    const opened = timeline.ofType(PROPOSAL_EVENT_TYPES.opened)[0]!;
    expect(opened.payload.statement).toBe('the origin rollback broke the CDN — 5xx started 14:02');
  });

  it('REFUSES the write when credential material survives the pass (fail closed)', async () => {
    // `serializeCapture`'s posture: a silent second-pass repair would leave the
    // defect in place for the next field. A JWT no detector removed is
    // unambiguous evidence of a miss, so the vote does not land — and neither
    // does the reason, which is the value we refused to publish.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const proposalId = await openAndCross(service);
    const before = timeline.events.length;
    const survivingJwt = 'eyJhbGciOiJIUzI1NiJ9.ZmFrZS1wYXlsb2Fk.c2lnbmF0dXJl';

    await expect(
      service.vote(SLUG, INCIDENT, RAE, proposalId, { position: 'support', reason: `use ${survivingJwt}` }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(timeline.events).toHaveLength(before);

    // The refusal names the CLASS and never the value: an error string is a log
    // line, and logging what we just refused to publish would defeat refusing it.
    await service
      .vote(SLUG, INCIDENT, RAE, proposalId, { position: 'support', reason: `use ${survivingJwt}` })
      .catch((error: Error) => {
        expect(error.message).toContain('JWT-shaped string');
        expect(error.message).not.toContain(survivingJwt);
      });
  });
});
