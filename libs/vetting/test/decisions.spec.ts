// decisions.spec.ts — Landfall Edge T181/T185 (US7 AS2, FR-050).
//
// THE FAILURE THIS SUITE EXISTS TO CATCH IS THE SAME SILENT ONE `proposals.spec.ts`
// names, one layer later: by the time a decision reaches the post-incident
// record, the counting is over. If the record merges an agent's signal into the
// list of votes, or prints a verdict it recomputed against today's roster
// instead of the one the room decided against, nothing errors — a reader simply
// believes something untrue about how a decision was made, in the artifact
// written specifically to be defensible afterwards.
import {
  PROPOSAL_EVENT_TYPES,
  buildConsideredNotAdmitted,
  buildDecisions,
  buildWrongContextSummary,
  flaggedEvent,
  isProposalEvent,
  positionEvent,
  projectClaims,
  projectProposals,
  projectVetting,
  restoredEvent,
  stagedEvent,
  votedEvent,
  type ActorRef,
  type ProposalEvent,
} from '../src';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'guest:sam', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };
const beacon: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };

let seq = 0;
function ev(type: string, payload: Record<string, unknown>): ProposalEvent {
  return { seq: seq++, type, occurredAt: new Date(1_700_000_000_000 + seq * 1000).toISOString(), payload };
}
beforeEach(() => {
  seq = 0;
});

const SNAPSHOT = { joinedHumanCount: 3, required: 2, humanFor: 2, humanAgainst: 0, voterKeys: ['human:u-dana', 'human:u-ravi'] };

function decided(): ProposalEvent[] {
  return [
    ev(PROPOSAL_EVENT_TYPES.opened, {
      proposalId: 'p-1',
      statement: 'the origin rollback broke the CDN',
      subject: 'cloudfront/origin',
      humanActorId: dana.humanActorId,
      displayName: dana.displayName,
      kind: dana.kind,
    }),
    ev(PROPOSAL_EVENT_TYPES.signal, {
      proposalId: 'p-1',
      position: 'support',
      confidence: 0.82,
      examinedArtifacts: ['cloudwatch/origin-5xx'],
      reason: 'the 5xx onset lines up with the deploy',
      agentInstanceId: beacon.agentInstanceId,
      displayName: beacon.displayName,
      kind: 'agent',
    }),
    ev(PROPOSAL_EVENT_TYPES.voted, {
      proposalId: 'p-1',
      position: 'support',
      humanActorId: dana.humanActorId,
      displayName: dana.displayName,
      kind: dana.kind,
      castVia: 'panel',
    }),
    ev(PROPOSAL_EVENT_TYPES.voted, {
      proposalId: 'p-1',
      position: 'support',
      humanActorId: ravi.humanActorId,
      displayName: ravi.displayName,
      kind: ravi.kind,
      castVia: 'bridge',
    }),
    ev(PROPOSAL_EVENT_TYPES.decided, { proposalId: 'p-1', verdict: 'accepted', snapshot: SNAPSHOT }),
  ];
}

describe('buildDecisions — FR-050 at decision granularity', () => {
  it('names every human who voted, with the surface the vote arrived through', () => {
    const [d] = buildDecisions(projectProposals(decided())).entries;
    expect(d.humanVotes.map((v) => [v.voter, v.voterKind, v.position, v.castVia])).toEqual([
      ['Dana Ops', 'member', 'support', 'panel'],
      ['Ravi IC', 'member', 'support', 'bridge'],
    ]);
  });

  it('agent evidence sits in a DIFFERENT field with a DIFFERENT shape, never among the votes', () => {
    const [d] = buildDecisions(projectProposals(decided())).entries;
    expect(d.agentSignals).toEqual([
      expect.objectContaining({
        agent: 'Diagnosis Agent',
        position: 'support',
        confidence: 0.82,
        examinedArtifacts: ['cloudwatch/origin-5xx'],
      }),
    ]);
    // A signal has `confidence` and `examinedArtifacts`; a vote has neither.
    // There is no merged list to read and no flag a renderer could ignore.
    expect(d.humanVotes.some((v) => 'confidence' in v)).toBe(false);
  });

  it('REPLAYS the verdict from its own snapshot instead of recomputing it', () => {
    const [d] = buildDecisions(projectProposals(decided())).entries;
    expect(d.snapshot).toEqual(SNAPSHOT);
    expect(d.verdictReproduced).toBe('accepted');
    expect(d.snapshotConsistent).toBe(true);
  });

  it('a snapshot that disagrees with the recorded verdict is FLAGGED, not quietly preferred', () => {
    // A rewritten record. `verdictFromSnapshot`'s docstring: this is a finding,
    // not a rounding difference — so the section must be able to say so.
    const events = decided();
    events[4] = ev(PROPOSAL_EVENT_TYPES.decided, {
      proposalId: 'p-1',
      verdict: 'accepted',
      snapshot: { joinedHumanCount: 9, required: 5, humanFor: 2, humanAgainst: 0, voterKeys: [] },
    });
    const [d] = buildDecisions(projectProposals(events)).entries;
    expect(d.verdict).toBe('accepted');
    expect(d.verdictReproduced).toBe('pending');
    expect(d.snapshotConsistent).toBe(false);
  });

  it('a vote under an AGENT actor is excluded from the names AND counted', () => {
    const events = [
      ...decided().slice(0, 4),
      ev(PROPOSAL_EVENT_TYPES.voted, {
        proposalId: 'p-1',
        position: 'support',
        agentInstanceId: beacon.agentInstanceId,
        displayName: beacon.displayName,
        kind: 'agent',
      }),
    ];
    const [d] = buildDecisions(projectProposals(events)).entries;
    expect(d.humanVotes).toHaveLength(2);
    expect(d.excludedNonHumanVotes).toBe(1);
  });

  it('a WITHDRAWN proposal reports `pending`, never `rejected`', () => {
    // A rejection nobody voted for is precisely what FR-026 forbids, and an
    // author retracting a proposal is not the room rejecting it.
    const events = [
      ...decided().slice(0, 2),
      ev(PROPOSAL_EVENT_TYPES.withdrawn, { proposalId: 'p-1' }),
    ];
    const [d] = buildDecisions(projectProposals(events)).entries;
    expect(d.state).toBe('withdrawn');
    expect(d.verdict).toBe('pending');
  });

  it('is total and explicit when empty', () => {
    expect(buildDecisions([])).toEqual({ entries: [], note: 'No proposals were opened.' });
    expect(() => buildDecisions(undefined)).not.toThrow();
  });

  it('is deterministic', () => {
    const first = buildDecisions(projectProposals(decided()));
    seq = 0; // the fixture's own counter, not the projection's — reset so the
    // second run produces the SAME events rather than the same events shifted.
    const second = buildDecisions(projectProposals(decided()));
    expect(first).toEqual(second);
  });

  it('never surfaces a raw actor id outside the snapshot the server stamped', () => {
    const [d] = buildDecisions(projectProposals(decided())).entries;
    const { snapshot: _snapshot, ...rest } = d;
    expect(JSON.stringify(rest)).not.toContain('u-dana');
    expect(JSON.stringify(rest)).not.toContain('u-ravi');
  });

  it('isProposalEvent recognizes the family and nothing else', () => {
    expect(isProposalEvent({ type: 'proposal.voted' })).toBe(true);
    expect(isProposalEvent({ type: 'claim.staged' })).toBe(false);
    expect(isProposalEvent(undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// T185 — the three flattened summaries, un-flattened.
// ---------------------------------------------------------------------------
describe('T185 — the section builders stop discarding what their sources carry', () => {
  const posted = { seq: 0, type: 'chat.message', occurredAt: 't0', payload: { humanActorId: dana.humanActorId, displayName: dana.displayName, kind: dana.kind, text: 'a stale log' } };
  function wrap(built: { type: string; payload: Record<string, unknown> }, at: number) {
    return { seq: at, type: built.type, occurredAt: `2026-07-23T10:0${at}:00.000Z`, payload: built.payload };
  }

  function flaggedAndRestored() {
    return [
      posted,
      wrap(flaggedEvent({ targetSeq: 0, targetKind: 'chat.message', reason: 'stale log from another incident', actor: ravi }, 't1'), 1),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: ravi }, 't2'), 2),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: beacon }, 't3'), 3),
      wrap(votedEvent({ targetSeq: 0, stance: 'dissent', actor: sam }, 't4'), 4),
      wrap(restoredEvent({ targetSeq: 0, actor: dana }, 't5'), 5),
    ];
  }

  it('the wrong-context entry NAMES its voters and keeps the human/agent split', () => {
    const [e] = buildWrongContextSummary(projectVetting(flaggedAndRestored())).entries;
    // The flattened string is kept (the UI renders it) and is no longer the only
    // thing carried.
    expect(e.voteOutcome).toBe('2 concur / 1 dissent');
    expect(e.voteBreakdown.concurByKind).toEqual({ human: 1, agent: 1 });
    expect(e.voters.map((v) => [v.by, v.stance]).sort()).toEqual(
      [
        ['Diagnosis Agent', 'concur'],
        ['Guest Sam', 'dissent'],
        ['Ravi IC', 'concur'],
      ].sort(),
    );
    expect(e.flaggedBy).toEqual([
      expect.objectContaining({ by: 'Ravi IC', reason: 'stale log from another incident' }),
    ]);
  });

  it('carries FR-006’s quarantine window rather than a boolean with no timestamps', () => {
    const [e] = buildWrongContextSummary(projectVetting(flaggedAndRestored())).entries;
    expect(e.contested).toBe(true);
    expect(e.quarantineWindow).toMatchObject({ open: false });
    expect(e.quarantineWindow!.toSeq).toBeGreaterThan(e.quarantineWindow!.fromSeq);
  });

  it('reports NO quarantine window for an item that was flagged but never quarantined', () => {
    const events = [posted, wrap(flaggedEvent({ targetSeq: 0, targetKind: 'chat.message', reason: 'maybe wrong', actor: ravi }, 't1'), 1)];
    const [e] = buildWrongContextSummary(projectVetting(events)).entries;
    expect(e.quarantineWindow).toBeUndefined();
  });

  it('the close-out appendix names who took a position, and how long the claim stood', () => {
    const events = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the cache eviction caused it', actor: beacon }, '2026-07-23T10:00:00.000Z'), 0),
      wrap(positionEvent({ claimSeq: 0, position: 'contest', reason: 'the timings do not line up', actor: ravi }, '2026-07-23T10:02:00.000Z'), 1),
    ];
    const [e] = buildConsideredNotAdmitted(projectClaims(events, {})).entries;
    expect(e.positions).toEqual([
      expect.objectContaining({ by: 'Ravi IC', kind: 'member', position: 'contest', reason: 'the timings do not line up' }),
    ]);
    expect(e.staged).toMatchObject({ fromSeq: 0 });
  });

  it('still never surfaces a raw id after the widening (FR-024)', () => {
    const events = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'x', actor: dana }, '2026-07-23T10:00:00.000Z'), 0),
      wrap(positionEvent({ claimSeq: 0, position: 'contest', actor: sam }, '2026-07-23T10:02:00.000Z'), 1),
    ];
    const s = JSON.stringify(buildConsideredNotAdmitted(projectClaims(events, {})));
    expect(s).not.toContain('u-dana');
    expect(s).not.toContain('guest:sam');
  });
});
