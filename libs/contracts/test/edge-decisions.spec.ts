// edge-decisions.spec.ts — Landfall Edge T013.
//
// The five properties `edge-decisions.ts` claims are structural are asserted
// here as properties, not as documentation:
//
//   1. no request carries an actor;
//   2. a human vote and an agent signal are different types;
//   3. an agent signal cannot express a vote;
//   4. `castVia` is on the record, never on the request;
//   5. a verdict carries its denominator.
//
// Points 1 and 4 are the ones that fail quietly if they are only conventions: a
// body whose identity claim is silently stripped returns 202 to a client that
// believes it voted as somebody else, and a client-asserted channel makes the
// chat bridge's duplicate-vote guard (FR-053) unenforceable — a failure that
// "looks like consensus rather than like a bug" (research.md R10).
import {
  AgentSignalSchema,
  ClaimLineSchema,
  ClaimOutcomeSchema,
  DECISION_POSITIONS,
  DenominatorSnapshotSchema,
  HumanVoteSchema,
  LINE_CLAIM_STATES,
  LineClaimViewSchema,
  LineKeySchema,
  OpenProposalSchema,
  PROPOSAL_STATES,
  PROPOSAL_VERDICTS,
  RELEASE_REASONS,
  TransferLineSchema,
  VOTE_CHANNELS,
  VoteOutcomeSchema,
} from '../src/dto/edge-decisions';

const KEY = '0199a0f0-0000-7000-8000-000000000020';
const ACTOR_KEYS = ['humanActorId', 'agentInstanceId', 'kind', 'sub', 'actor', 'displayName'];

describe('no request carries an actor (property 1)', () => {
  const requests: Array<[string, { safeParse: (v: unknown) => { success: boolean } }, Record<string, unknown>]> = [
    ['OpenProposalSchema', OpenProposalSchema, { statement: 'checkout-api is implicated', subject: 'checkout-api', idempotencyKey: KEY }],
    ['HumanVoteSchema', HumanVoteSchema, { position: 'support', idempotencyKey: KEY }],
    ['AgentSignalSchema', AgentSignalSchema, { position: 'support', confidence: 0.8, examinedArtifacts: [], idempotencyKey: KEY }],
    ['ClaimLineSchema', ClaimLineSchema, { lineKey: 'checkout-api', label: 'CloudFront 5xx on checkout', idempotencyKey: KEY }],
  ];

  it.each(requests)('%s accepts its own valid body', (_name, schema, body) => {
    expect(schema.safeParse(body).success).toBe(true);
  });

  it.each(requests)('%s refuses a body that names an actor', (_name, schema, body) => {
    for (const key of ACTOR_KEYS) {
      // `.strict()`, not `.strip()`: a stripped identity claim means the caller
      // got a 202 and believes it acted as whoever it named.
      expect(schema.safeParse({ ...body, [key]: 'someone-else' }).success).toBe(false);
    }
  });
});

describe('a human vote and an agent signal are different types (properties 2 and 3)', () => {
  const vote = { position: 'support' as const, idempotencyKey: KEY };
  const signal = { position: 'support' as const, confidence: 0.8, examinedArtifacts: ['checkout-api'], idempotencyKey: KEY };

  it('a vote cannot carry evidence fields', () => {
    // If one schema accepted both shapes, FR-050's structural separation in the
    // export would be a convention in a service rather than a property.
    expect(HumanVoteSchema.safeParse({ ...vote, confidence: 0.8 }).success).toBe(false);
    expect(HumanVoteSchema.safeParse({ ...vote, examinedArtifacts: ['x'] }).success).toBe(false);
  });

  it('a signal REQUIRES the evidence fields a vote does not have', () => {
    for (const key of ['confidence', 'examinedArtifacts']) {
      const body: Record<string, unknown> = { ...signal };
      delete body[key];
      expect(AgentSignalSchema.safeParse(body).success).toBe(false);
    }
  });

  it('a signal has no field that could make it count as a vote', () => {
    for (const key of ['vote', 'counts', 'castVia', 'weight', 'quorum']) {
      expect(AgentSignalSchema.safeParse({ ...signal, [key]: true }).success).toBe(false);
    }
  });

  it('confidence is the repos existing [0,1] scale, not a third one', () => {
    for (const confidence of [0, 0.5, 1]) {
      expect(AgentSignalSchema.safeParse({ ...signal, confidence }).success).toBe(true);
    }
    for (const confidence of [-0.1, 1.1, 100, 'high', null]) {
      expect(AgentSignalSchema.safeParse({ ...signal, confidence }).success).toBe(false);
    }
  });

  it('both share exactly one vocabulary: the position', () => {
    for (const position of DECISION_POSITIONS) {
      expect(HumanVoteSchema.safeParse({ ...vote, position }).success).toBe(true);
      expect(AgentSignalSchema.safeParse({ ...signal, position }).success).toBe(true);
    }
    for (const position of ['abstain', 'yes', '', null]) {
      expect(HumanVoteSchema.safeParse({ ...vote, position }).success).toBe(false);
      expect(AgentSignalSchema.safeParse({ ...signal, position }).success).toBe(false);
    }
  });
});

describe('castVia is on the record, never on the request (property 4)', () => {
  it('the vote request has nowhere to put a channel', () => {
    for (const castVia of VOTE_CHANNELS) {
      expect(
        HumanVoteSchema.safeParse({ position: 'support', idempotencyKey: KEY, castVia }).success,
      ).toBe(false);
    }
  });

  it('the channel vocabulary is closed and includes the chat bridge', () => {
    expect([...VOTE_CHANNELS]).toEqual(['panel', 'web', 'chat-bridge']);
  });
});

describe('a verdict carries its denominator (property 5)', () => {
  const snapshot = {
    joinedHumanCount: 5,
    required: 3,
    humanFor: 3,
    humanAgainst: 1,
    voterKeys: ['human:a', 'human:b', 'human:c', 'human:d'],
  };

  it('accepts a full snapshot', () => {
    expect(DenominatorSnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });

  it('requires every counter — a partial snapshot cannot reproduce a verdict', () => {
    // The denominator moves during a vote (someone joins, a heartbeat lease
    // expires), so a record generated later reproduces the verdict only if the
    // denominator that produced it was materialized with it.
    for (const key of Object.keys(snapshot)) {
      const body: Record<string, unknown> = { ...snapshot };
      delete body[key];
      expect(DenominatorSnapshotSchema.safeParse(body).success).toBe(false);
    }
  });

  it('has exactly three verdicts, because REJECTED is first-class (FR-031)', () => {
    expect([...PROPOSAL_VERDICTS]).toEqual(['accepted', 'rejected', 'pending']);
  });

  it('has an open state that is a resting state, not a timeout', () => {
    // Clarifications 2026-08-31 follow-up: nothing forces a verdict. The only
    // exit from `open` other than a majority is `withdrawn`, so there is no
    // `expired`, no `abandoned` and no `stalled` in this vocabulary.
    expect([...PROPOSAL_STATES]).toEqual(['open', 'accepted', 'rejected', 'withdrawn']);
    for (const invented of ['expired', 'stalled', 'abandoned', 'timed-out']) {
      expect(PROPOSAL_STATES as readonly string[]).not.toContain(invented);
    }
  });
});

describe('the vote outcome tells the voter what happened, including the withdraw race', () => {
  it('accepts a vote that landed on a just-withdrawn proposal', () => {
    // spec.md:224 — the log is append-only so the vote is accepted into it, it
    // does not change a terminal state, and the voter is TOLD.
    const outcome = { accepted: true, proposalState: 'withdrawn' as const, seq: 41 };
    expect(VoteOutcomeSchema.parse(outcome)).toEqual(outcome);
  });

  it('can report that this vote replaced the voters earlier position (FR-028)', () => {
    const outcome = {
      accepted: true,
      proposalState: 'open' as const,
      replacedPosition: 'oppose' as const,
      seq: 42,
    };
    expect(VoteOutcomeSchema.parse(outcome)).toEqual(outcome);
  });
});

describe('LineClaim — the specs "Claim", deliberately renamed', () => {
  it('takes a bare-identifier lineKey and puts the prose in label', () => {
    // A line key reaches other people's screens and other people's agent
    // context, so it carries a subject and nothing else.
    for (const lineKey of ['checkout-api', 'cloudfront/dist-e2', 'db:orders-primary']) {
      expect(LineKeySchema.safeParse(lineKey).success).toBe(true);
    }
    for (const lineKey of ['Checkout API', 'kubectl -n prod get pods', '', '-rf', 'a|b']) {
      expect(LineKeySchema.safeParse(lineKey).success).toBe(false);
    }
  });

  it('reports LOSING a race as a normal outcome carrying the winner (FR-029)', () => {
    // "exactly one succeeds, and BOTH parties are informed" — so losing is an
    // outcome, not an error, and it names who holds it by DISPLAY NAME.
    const lost = {
      outcome: 'lost' as const,
      lineKey: 'checkout-api',
      heldBy: { displayName: 'Dana', kind: 'member' },
      seq: 44,
    };
    expect(ClaimOutcomeSchema.parse(lost)).toEqual(lost);
    expect(
      ClaimOutcomeSchema.safeParse({ ...lost, heldBy: { humanActorId: KEY } }).success,
    ).toBe(false);
  });

  it('distinguishes a voluntary release from a lease expiry', () => {
    // One liveness signal, two consequences (FR-029/FR-030). The record's
    // `ownership` section has to be able to tell "they handed it over" from
    // "their laptop slept", so the reason is part of the projection.
    expect([...RELEASE_REASONS]).toEqual(['voluntary', 'lease-expired']);
    for (const releaseReason of RELEASE_REASONS) {
      expect(
        LineClaimViewSchema.safeParse({
          claimId: KEY,
          lineKey: 'checkout-api',
          label: 'CloudFront 5xx on checkout',
          holder: { displayName: 'Dana', kind: 'member' },
          claimedAtSeq: 10,
          state: 'released',
          releasedAtSeq: 20,
          releaseReason,
        }).success,
      ).toBe(true);
    }
    expect([...LINE_CLAIM_STATES]).toEqual(['held', 'released', 'transferred']);
  });

  it('names a transfer RECIPIENT and still refuses to name the actor', () => {
    const body = { toHumanActorId: KEY, idempotencyKey: KEY };
    expect(TransferLineSchema.safeParse(body).success).toBe(true);
    expect(TransferLineSchema.safeParse({ ...body, humanActorId: KEY }).success).toBe(false);
    expect(TransferLineSchema.safeParse({ ...body, toHumanActorId: 'dana' }).success).toBe(false);
  });
});
