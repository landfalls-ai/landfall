// proposals.spec.ts — Landfall Edge US4 (T096, T097, T099, T114;
// quickstart.md §8, FR-024–FR-031).
//
// THE FAILURE THIS SUITE EXISTS TO CATCH IS SILENT. If an agent position ever
// reached the tally, nothing would look broken: a proposal would simply reach a
// verdict sooner than it should, in a room where people are deciding under
// pressure, and the thing that produced the false consensus is several
// investigators running similar models against the same data — correlated
// guesses that READ as independent corroboration. There is no error message for
// that, which is why FR-025 asks for the exclusion to be STRUCTURAL and why the
// tests below assert the shape of the call rather than the value of a flag.
import {
  PROPOSAL_EVENT_TYPES,
  decideProposal,
  denominatorSnapshotOf,
  humanVoterKeys,
  projectProposals,
  requiredForMajority,
  tallyHumanVotes,
  verdictFromSnapshot,
  tallyPositions,
  type ActorRef,
  type ProposalEvent,
} from '../src';

// ---------------------------------------------------------------------------
// A room: two humans who decide, three agents that supply evidence.
// ---------------------------------------------------------------------------

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const agents: ActorRef[] = [
  { humanActorId: 'u-dana', agentInstanceId: 'edge-a1', displayName: 'Dana (Claude Code)', kind: 'agent' },
  { humanActorId: 'u-ravi', agentInstanceId: 'edge-a2', displayName: 'Ravi (Codex)', kind: 'agent' },
  { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' },
];

let seq = 0;
function ev(type: string, payload: Record<string, unknown>): ProposalEvent {
  return { seq: seq++, type, occurredAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(), payload };
}

function opened(proposalId: string, by: ActorRef, subject = 'cloudfront-origin-rollback'): ProposalEvent {
  return ev(PROPOSAL_EVENT_TYPES.opened, {
    proposalId,
    statement: 'the origin rollback is what broke the CDN',
    subject,
    humanActorId: by.humanActorId,
    displayName: by.displayName,
    kind: by.kind,
  });
}

function voted(proposalId: string, by: ActorRef, position: 'support' | 'oppose'): ProposalEvent {
  return ev(PROPOSAL_EVENT_TYPES.voted, {
    proposalId,
    position,
    humanActorId: by.humanActorId,
    agentInstanceId: by.agentInstanceId,
    displayName: by.displayName,
    kind: by.kind,
    castVia: 'panel',
  });
}

function signalled(proposalId: string, by: ActorRef, position: 'support' | 'oppose'): ProposalEvent {
  return ev(PROPOSAL_EVENT_TYPES.signal, {
    proposalId,
    position,
    confidence: 0.9,
    examinedArtifacts: ['cloudfront/dist-1', 'deploy/sha-abc123'],
    humanActorId: by.humanActorId,
    agentInstanceId: by.agentInstanceId,
    displayName: by.displayName,
    kind: by.kind,
  });
}

beforeEach(() => {
  seq = 0;
});

// ---------------------------------------------------------------------------
// T096 — quickstart §8's scenario, end to end through the projection.
// ---------------------------------------------------------------------------

describe('quickstart §8: three agents support, two humans vote against (T096)', () => {
  // Two joined humans, so a strict majority is 2 — both of them vote NO.
  const JOINED_HUMANS = 2;

  function room(): ReturnType<typeof projectProposals>[number] {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      signalled('p-1', agents[0]!, 'support'),
      signalled('p-1', agents[1]!, 'support'),
      signalled('p-1', agents[2]!, 'support'),
      voted('p-1', dana, 'oppose'),
      voted('p-1', ravi, 'oppose'),
    ];
    const [entry] = projectProposals(timeline);
    return entry!;
  }

  it('is REJECTED — not accepted, and not pending because the agents were counted', () => {
    const entry = room();
    const decision = decideProposal(tallyHumanVotes(entry), JOINED_HUMANS, {
      voterKeys: humanVoterKeys(entry),
    });

    // A verdict of "accepted" means three agent supporters outvoted two humans.
    // A verdict of "pending" means the three agent supporters were counted
    // against the two human opposers and cancelled them out. Both are the same
    // bug wearing different clothes; quickstart §8 names them both as FAIL.
    expect(decision.verdict).toBe('rejected');
    expect(decision.humanFor).toBe(0);
    expect(decision.humanAgainst).toBe(2);
    expect(decision.required).toBe(2);
  });

  it('the record NAMES the two humans who decided (FR-050, US4 independent test)', () => {
    const entry = room();
    // Display names, never raw ids — this codebase's own rule
    // (`libs/vetting/src/appendix.ts`), and the payloads carry the name because
    // it is resolved server-side at write time.
    expect(entry.votes.map((v) => v.actor.displayName)).toEqual(['Dana Ops', 'Ravi IC']);
    expect(entry.votes.every((v) => v.position === 'oppose')).toBe(true);
  });

  it('keeps the agents’ evidence, structurally separated from the votes (FR-024)', () => {
    const entry = room();
    // FR-050 needs the evidence in the record. What it must not be is a vote.
    expect(entry.signals).toHaveLength(3);
    expect(entry.votes).toHaveLength(2);
    // The two record types are not one schema with a discriminator: a signal
    // carries confidence and examined artifacts, a vote carries neither.
    expect(entry.signals.every((s) => typeof s.confidence === 'number')).toBe(true);
    expect(entry.signals.every((s) => s.examinedArtifacts.length > 0)).toBe(true);
    expect(entry.votes.every((v) => !('confidence' in v))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// T097 — FR-025 is STRUCTURAL, mirroring quorum.spec.ts:135-139's shape.
// ---------------------------------------------------------------------------

describe('FR-025 is enforced structurally, not by a flag (T097)', () => {
  it('agent positions are never passed into the tally AT ALL', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      ...agents.map((a) => signalled('p-1', a, 'support')),
    ];
    const [entry] = projectProposals(timeline);

    const tally = tallyHumanVotes(entry!);

    // The load-bearing assertion: not "the agents were counted and then
    // discounted", but that the tally the decision sees contains NOTHING.
    // `distinct` is the number of actors whose positions reached it.
    expect(tally.distinct).toBe(0);
    expect(tally.support).toBe(0);
    expect(tally.byKind.agent).toBe(0);
    expect(humanVoterKeys(entry!)).toEqual([]);
  });

  it('there is no argument to decideProposal that could let agents count', () => {
    // The same property `quorum.spec.ts:110-113` asserts of
    // `meetsCorroborationQuorum`: the exclusion is not reachable from the call
    // site. `decideProposal` takes (tally, denominator, {voterKeys}) — nothing
    // there is a policy value, and `DecideProposalOptions` has exactly one
    // field, which is provenance for the snapshot rather than a rule.
    expect(decideProposal.length).toBe(3);
  });

  it('IGNORES agent counts even in a tally that somehow carries them', () => {
    // Defence in depth, and deliberately so: FR-025's failure is silent, so the
    // exclusion is worth being true in two independent places rather than at one
    // seam a refactor can pass through. A tally hand-built with fifty agent
    // supporters decides exactly as one with none.
    const flooded = tallyPositions(
      Array.from({ length: 50 }, (_, i) => ({
        actor: { humanActorId: '', agentInstanceId: `bot-${i}`, displayName: `Bot ${i}`, kind: 'agent' as const },
        support: true,
      })),
    );
    expect(flooded.support).toBe(50);

    const decision = decideProposal(flooded, 3);
    expect(decision.humanFor).toBe(0);
    expect(decision.verdict).toBe('pending');
  });

  it('this is exactly where decideProposal and meetsCorroborationQuorum differ', () => {
    // `quorum.spec.ts:131-133` asserts as DESIRED that one human plus one agent
    // meets a bar of two. That rule is right for admission and quarantine and
    // wrong for FR-030, which is why this module does not reuse it. Asserted
    // rather than commented, so a later "why not just call the shared one?"
    // has an answer that fails a test.
    const mixed = tallyPositions([
      { actor: dana, support: true },
      { actor: agents[0]!, support: true },
    ]);
    expect(mixed.support).toBe(2); // what meetsCorroborationQuorum(2, 1, 2) sees
    expect(decideProposal(mixed, 2).humanFor).toBe(1); // what FR-030 sees
    expect(decideProposal(mixed, 2).verdict).toBe('pending');
  });
});

// ---------------------------------------------------------------------------
// T099 — FR-028: replace, not accumulate.
// ---------------------------------------------------------------------------

describe('FR-028: a second vote from the same voter REPLACES the first (T099)', () => {
  it('a changed mind is one voter, on the new side', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      voted('p-1', ravi, 'support'),
      voted('p-1', ravi, 'oppose'),
    ];
    const [entry] = projectProposals(timeline);

    // BOTH votes are on the record — the log is append-only and a changed mind
    // is a fact about the investigation.
    expect(entry!.votes).toHaveLength(2);

    // The TALLY sees one voter, on their latest position. This falls out of
    // `tallyPositions`'s latest-wins `active.set(key, p)` map, which is asserted
    // here rather than trusted: it is the mechanism FR-028 rides on, and the
    // whole reason the raw positions are not counted directly.
    const tally = tallyHumanVotes(entry!);
    expect(tally.distinct).toBe(1);
    expect(tally.support).toBe(0);
    expect(tally.oppose).toBe(1);
    expect(humanVoterKeys(entry!)).toEqual(['human:u-ravi']);
  });

  it('a flooder cannot manufacture a majority', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      ...Array.from({ length: 20 }, () => voted('p-1', ravi, 'support')),
    ];
    const [entry] = projectProposals(timeline);
    const decision = decideProposal(tallyHumanVotes(entry!), 5);
    expect(decision.humanFor).toBe(1);
    expect(decision.verdict).toBe('pending');
  });
});

// ---------------------------------------------------------------------------
// FR-030's majority, and T114's no-forcing-function property.
// ---------------------------------------------------------------------------

describe('FR-030: simple majority of currently-joined humans', () => {
  it('is a STRICT majority — 5 joined needs 3, and so does 4', () => {
    expect(requiredForMajority(5)).toBe(3);
    expect(requiredForMajority(4)).toBe(3);
    expect(requiredForMajority(1)).toBe(1);
    expect(requiredForMajority(0)).toBe(0);
  });

  it('an empty room is pending, never accepted', () => {
    // `0 >= 0` would accept every proposal in a room with nobody in it. The
    // denominator being zero means there is no majority to reach, not that one
    // has been reached.
    expect(decideProposal(tallyPositions([]), 0).verdict).toBe('pending');
  });

  it('five joined humans and two votes stays pending INDEFINITELY (T114)', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      voted('p-1', dana, 'support'),
      voted('p-1', ravi, 'support'),
    ];
    const [entry] = projectProposals(timeline);
    const decision = decideProposal(tallyHumanVotes(entry!), 5);

    expect(decision.verdict).toBe('pending');
    expect(decision.humanFor).toBe(2);
    expect(decision.required).toBe(3);
    // `pending` is a RESTING state. The projection keeps the proposal `open`
    // and nothing in this module can move it — see the next test.
    expect(entry!.state).toBe('open');
  });

  it('NOTHING in this module takes a clock — there is no expiry to reach', () => {
    // T114 asks for the absence to be asserted rather than commented, the way
    // T117 asserts unreachability. A timeout, an auto-escalation or an
    // abstention rule would each need a notion of NOW, and there is none: the
    // decision is a pure function of a tally and a denominator, so the same
    // inputs decide the same way a week later.
    const timeline: ProposalEvent[] = [opened('p-1', dana), voted('p-1', dana, 'support')];
    const [entry] = projectProposals(timeline);
    const first = decideProposal(tallyHumanVotes(entry!), 5);
    const later = decideProposal(tallyHumanVotes(projectProposals(timeline)[0]!), 5);
    expect(later).toEqual(first);
    expect(decideProposal.length).toBe(3); // (tally, denominator, opts) — no `now`
  });

  it('a guest counts as a human voter (they are in the room and they decided)', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      voted('p-1', sam, 'support'),
      voted('p-1', dana, 'support'),
    ];
    const [entry] = projectProposals(timeline);
    expect(decideProposal(tallyHumanVotes(entry!), 3).verdict).toBe('accepted');
  });

  it('the denominator MOVING can take a proposal back to pending with no vote cast', () => {
    // Correct, and the reason T108's snapshot exists. Somebody's heartbeat lease
    // expired, so the room got bigger relative to the votes already in.
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      voted('p-1', dana, 'support'),
      voted('p-1', ravi, 'support'),
    ];
    const [entry] = projectProposals(timeline);
    const tally = tallyHumanVotes(entry!);
    expect(decideProposal(tally, 3).verdict).toBe('accepted');
    expect(decideProposal(tally, 6).verdict).toBe('pending');
  });
});

// ---------------------------------------------------------------------------
// T108/T101 — the snapshot, and what it is for.
// ---------------------------------------------------------------------------

describe('the denominator snapshot makes a verdict reproducible (T108)', () => {
  it('reproduces the recorded verdict after the roster has moved', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      voted('p-1', dana, 'support'),
      voted('p-1', ravi, 'support'),
    ];
    const [entry] = projectProposals(timeline);
    const decision = decideProposal(tallyHumanVotes(entry!), 3, { voterKeys: humanVoterKeys(entry!) });
    const snapshot = denominatorSnapshotOf(decision);

    expect(decision.verdict).toBe('accepted');
    expect(snapshot).toEqual({
      joinedHumanCount: 3,
      required: 2,
      humanFor: 2,
      humanAgainst: 0,
      voterKeys: ['human:u-dana', 'human:u-ravi'],
    });

    // The room has since grown to nine. Recomputing against the LIVE roster
    // would now say `pending` — the recorded verdict is only reproducible
    // because the numbers that produced it travel with it.
    expect(decideProposal(tallyHumanVotes(entry!), 9).verdict).toBe('pending');
    expect(verdictFromSnapshot(snapshot)).toBe('accepted');
  });

  it('voterKeys are voterKey() outputs, sorted and deduped', () => {
    const decision = decideProposal(tallyPositions([]), 4, {
      voterKeys: ['human:u-ravi', 'human:u-dana', 'human:u-ravi'],
    });
    expect(denominatorSnapshotOf(decision).voterKeys).toEqual(['human:u-dana', 'human:u-ravi']);
  });
});

// ---------------------------------------------------------------------------
// T115 — the withdraw race, and terminal states.
// ---------------------------------------------------------------------------

describe('the withdraw race (spec.md:224, T115)', () => {
  it('a vote arriving after a withdrawal is RECORDED and does not change the state', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      ev(PROPOSAL_EVENT_TYPES.withdrawn, { proposalId: 'p-1', humanActorId: dana.humanActorId }),
      voted('p-1', ravi, 'support'),
    ];
    const [entry] = projectProposals(timeline);

    // The log is append-only: the vote happened and the record says so.
    expect(entry!.votes).toHaveLength(1);
    // But a terminal proposal is terminal. The voter is told which state their
    // vote landed on — that is `VoteOutcome.proposalState` on the write path.
    expect(entry!.state).toBe('withdrawn');
  });

  it('a decision after a withdrawal does not reopen or overwrite it', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      ev(PROPOSAL_EVENT_TYPES.withdrawn, { proposalId: 'p-1', humanActorId: dana.humanActorId }),
      ev(PROPOSAL_EVENT_TYPES.decided, { proposalId: 'p-1', verdict: 'accepted' }),
    ];
    expect(projectProposals(timeline)[0]!.state).toBe('withdrawn');
  });

  it('a second decision on a decided proposal is ignored', () => {
    const timeline: ProposalEvent[] = [
      opened('p-1', dana),
      ev(PROPOSAL_EVENT_TYPES.decided, {
        proposalId: 'p-1',
        verdict: 'rejected',
        snapshot: { joinedHumanCount: 2, required: 2, humanFor: 0, humanAgainst: 2, voterKeys: [] },
      }),
      ev(PROPOSAL_EVENT_TYPES.decided, { proposalId: 'p-1', verdict: 'accepted' }),
    ];
    const [entry] = projectProposals(timeline);
    expect(entry!.state).toBe('rejected');
    expect(entry!.decidedSnapshot?.humanAgainst).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// The fold's own edge cases.
// ---------------------------------------------------------------------------

describe('projectProposals is total and refuses to invent proposals', () => {
  it('ignores an event for a proposal it never saw opened', () => {
    expect(projectProposals([voted('p-ghost', dana, 'support')])).toEqual([]);
  });

  it('ignores non-proposal events entirely', () => {
    expect(projectProposals([{ seq: 0, type: 'line.claimed', payload: { claimId: 'c1' } }])).toEqual([]);
  });

  it('never throws on malformed input', () => {
    expect(() => projectProposals([])).not.toThrow();
    expect(() =>
      projectProposals([{ seq: 0, type: PROPOSAL_EVENT_TYPES.opened } as ProposalEvent]),
    ).not.toThrow();
    expect(() =>
      projectProposals([
        opened('p-1', dana),
        { seq: 9, type: PROPOSAL_EVENT_TYPES.signal, payload: { proposalId: 'p-1', examinedArtifacts: 'not-an-array' } },
      ]),
    ).not.toThrow();
  });

  it('orders by seq, not by occurredAt — two events in the same second resolve by sequence', () => {
    const sameInstant = '2026-08-31T12:00:00.000Z';
    const timeline: ProposalEvent[] = [
      { seq: 2, type: PROPOSAL_EVENT_TYPES.withdrawn, occurredAt: sameInstant, payload: { proposalId: 'p-1' } },
      {
        seq: 1,
        type: PROPOSAL_EVENT_TYPES.opened,
        occurredAt: sameInstant,
        payload: { proposalId: 'p-1', statement: 's', subject: 'x', humanActorId: 'u-dana', kind: 'member' },
      },
    ];
    expect(projectProposals(timeline)[0]!.state).toBe('withdrawn');
  });
});
