// us4-decisions-panel.spec.ts — the Decisions panel's rules, as data
// (Landfall Edge T111; FR-024, FR-030, US4 AS4).
//
// The component itself is thin by design and the rules live in
// `decisions-view.ts`, for the reason `brief-order.ts` already records: a rule
// expressed only as JSX is a rule any refactor reverses silently. These are the
// three that matter, and each fails invisibly:
//
//   • merge the two lists and an agent's guess renders in the same row as a
//     person's decision, in the panel somebody reads under pressure to find out
//     what the room decided;
//   • count raw vote events instead of latest-per-voter and the panel shows a
//     majority the SERVER does not agree exists;
//   • call an open proposal "stalled" and somebody invents a timeout to make the
//     warning go away — which is exactly the forcing function T114 refuses.
import { PROPOSAL_EVENT_TYPES, projectProposals, requiredForMajority, type ProposalEvent } from '@landfall/vetting';

import { buildDecisionsView, standingOf } from '../src/panel/ui/decisions-view';

let seq = 0;
const ev = (type: string, payload: Record<string, unknown>): ProposalEvent => ({ seq: seq++, type, payload });

const opened = (id: string, statement = 'the origin rollback is what broke the CDN'): ProposalEvent =>
  ev(PROPOSAL_EVENT_TYPES.opened, {
    proposalId: id,
    statement,
    subject: 'cloudfront-origin',
    humanActorId: 'u-dana',
    displayName: 'Dana Ops',
    kind: 'member',
  });

const voted = (
  id: string,
  who: { humanActorId: string; displayName: string; kind?: string },
  position: 'support' | 'oppose',
  castVia = 'panel',
): ProposalEvent =>
  ev(PROPOSAL_EVENT_TYPES.voted, { proposalId: id, position, castVia, kind: 'member', ...who });

const signalled = (id: string, position: 'support' | 'oppose'): ProposalEvent =>
  ev(PROPOSAL_EVENT_TYPES.signal, {
    proposalId: id,
    position,
    confidence: 0.92,
    examinedArtifacts: ['cloudfront/dist-1'],
    agentInstanceId: 'edge-a1',
    displayName: 'Dana (Claude Code)',
    kind: 'agent',
  });

const view = (timeline: ProposalEvent[], joinedHumanCount: number, viewerVoterKey?: string) =>
  buildDecisionsView({
    proposals: projectProposals(timeline),
    joinedHumanCount,
    requiredForMajority,
    ...(viewerVoterKey ? { viewerVoterKey } : {}),
  });

beforeEach(() => {
  seq = 0;
});

describe('agent evidence and human votes are STRUCTURALLY distinct (T111, FR-024)', () => {
  it('arrives as two lists and is never merged into one', () => {
    const [row] = view(
      [
        opened('p-1'),
        signalled('p-1', 'support'),
        signalled('p-1', 'support'),
        voted('p-1', { humanActorId: 'u-dana', displayName: 'Dana Ops' }, 'oppose'),
      ],
      2,
    );

    expect(row!.votes).toHaveLength(1);
    expect(row!.signals).toHaveLength(2);
    // The load-bearing negative: nothing in the votes list carries a signal's
    // fields, and nothing in the signals list carries a vote's. A merged array
    // with a `kind` discriminator would satisfy the counts above and fail here.
    expect(row!.votes.every((v) => !('confidence' in v))).toBe(true);
    expect(row!.signals.every((s) => typeof s.confidence === 'number')).toBe(true);
  });

  it('agent positions never move the tally the panel prints', () => {
    const [row] = view([opened('p-1'), signalled('p-1', 'support'), signalled('p-1', 'support')], 3);
    expect(row!.humanFor).toBe(0);
    expect(row!.humanAgainst).toBe(0);
    expect(row!.standing).toContain('0 of 3');
  });

  it('an agent that somehow appears in the votes list is still not counted', () => {
    // Defence in depth against the server-side residual
    // (`participant-actor.service.ts:36-45`): the panel is the surface a human
    // reads a tally off, so it does not depend on the write path having been
    // perfect.
    const [row] = view(
      [
        opened('p-1'),
        voted('p-1', { humanActorId: 'u-dana', displayName: 'Bot', kind: 'agent' }, 'support'),
      ],
      2,
    );
    expect(row!.humanFor).toBe(0);
    expect(row!.votes).toHaveLength(0);
  });
});

describe('the panel counts votes the way the SERVER tallies them (FR-028)', () => {
  it('a changed mind is one voter, on their latest position', () => {
    const [row] = view(
      [
        opened('p-1'),
        voted('p-1', { humanActorId: 'u-ravi', displayName: 'Ravi IC' }, 'support'),
        voted('p-1', { humanActorId: 'u-ravi', displayName: 'Ravi IC' }, 'oppose'),
      ],
      3,
    );
    // Two vote EVENTS, one voter. Counting the events would show a majority of
    // two that one person holds.
    expect(row!.votes).toHaveLength(1);
    expect(row!.humanFor).toBe(0);
    expect(row!.humanAgainst).toBe(1);
  });

  it('a vote from the chat bridge and one from the panel are one voter', () => {
    // US8 scenario 2, from the panel's side. The collapse is on the person, not
    // on the channel — `castVia` is provenance the panel SHOWS, never something
    // it counts by.
    const [row] = view(
      [
        opened('p-1'),
        voted('p-1', { humanActorId: 'u-dana', displayName: 'Dana Ops' }, 'support', 'panel'),
        voted('p-1', { humanActorId: 'u-dana', displayName: 'Dana Ops' }, 'support', 'chat-bridge'),
      ],
      2,
    );
    expect(row!.humanFor).toBe(1);
    expect(row!.votes[0]!.castVia).toBe('chat-bridge');
  });
});

describe('an open proposal is rendered as OPEN, never as stalled (T114)', () => {
  it('prints the live tally against the current denominator', () => {
    const [row] = view(
      [
        opened('p-1'),
        voted('p-1', { humanActorId: 'u-dana', displayName: 'Dana Ops' }, 'support'),
        voted('p-1', { humanActorId: 'u-ravi', displayName: 'Ravi IC' }, 'support'),
      ],
      5,
    );
    expect(row!.state).toBe('open');
    expect(row!.standing).toBe('Open — 2 of 5 investigators voted, 3 needed either way');
  });

  it('no wording on an open proposal implies failure, expiry or a deadline', () => {
    // The words are the requirement. Each of these describes something going
    // wrong, and nothing has.
    for (const denominator of [0, 1, 2, 5, 40]) {
      const line = standingOf({ state: 'open', humanFor: 1, humanAgainst: 0, joinedHumanCount: denominator, required: requiredForMajority(denominator) });
      expect(line.toLowerCase()).not.toMatch(/stall|expir|timed out|timeout|overdue|failed|deadline|waiting for/);
      expect(line).toContain('Open');
    }
  });

  it('the denominator MOVING changes the standing with no vote cast', () => {
    // Correct and deliberate (FR-030): somebody's heartbeat lease expired, or a
    // colleague joined. The panel shows the truth rather than freezing the last
    // flattering number.
    const timeline = [
      opened('p-1'),
      voted('p-1', { humanActorId: 'u-dana', displayName: 'Dana Ops' }, 'support'),
      voted('p-1', { humanActorId: 'u-ravi', displayName: 'Ravi IC' }, 'support'),
    ];
    expect(view(timeline, 3)[0]!.standing).toContain('2 needed');
    expect(view(timeline, 6)[0]!.standing).toContain('4 needed');
  });

  it('nudges the PERSON, not the proposal, and only while it is open', () => {
    const timeline = [opened('p-1'), voted('p-1', { humanActorId: 'u-dana', displayName: 'Dana Ops' }, 'support')];
    expect(view(timeline, 3, 'human:u-ravi')[0]!.awaitingYourVote).toBe(true);
    expect(view(timeline, 3, 'human:u-dana')[0]!.awaitingYourVote).toBe(false);
    // No viewer identity yet (before the daemon has joined) means no nudge,
    // rather than a nudge aimed at nobody.
    expect(view(timeline, 3)[0]!.awaitingYourVote).toBe(false);
  });

  it('a decided or withdrawn proposal says what happened', () => {
    expect(standingOf({ state: 'accepted', humanFor: 3, humanAgainst: 1, joinedHumanCount: 4, required: 3 })).toContain('Accepted');
    expect(standingOf({ state: 'rejected', humanFor: 0, humanAgainst: 2, joinedHumanCount: 2, required: 2 })).toContain('Rejected');
    expect(standingOf({ state: 'withdrawn', humanFor: 0, humanAgainst: 0, joinedHumanCount: 2, required: 2 })).toContain('Withdrawn');
  });
});

describe('ordering puts what needs a person at the top', () => {
  it('open first, then decided, then withdrawn — newest first within each', () => {
    const timeline: ProposalEvent[] = [
      opened('p-old-open', 'oldest open'),
      opened('p-withdrawn', 'withdrawn one'),
      ev(PROPOSAL_EVENT_TYPES.withdrawn, { proposalId: 'p-withdrawn' }),
      opened('p-decided', 'decided one'),
      ev(PROPOSAL_EVENT_TYPES.decided, {
        proposalId: 'p-decided',
        verdict: 'rejected',
        snapshot: { joinedHumanCount: 2, required: 2, humanFor: 0, humanAgainst: 2, voterKeys: [] },
      }),
      opened('p-new-open', 'newest open'),
    ];
    expect(view(timeline, 2).map((r) => r.proposalId)).toEqual([
      'p-new-open',
      'p-old-open',
      'p-decided',
      'p-withdrawn',
    ]);
  });

  it('orders by seq, never by the random proposal id', () => {
    // `openedAtSeq` is the only ordering authority (Appendix A7). A UUID sort
    // would look deterministic and be arbitrary.
    const rows = view([opened('zzz-first'), opened('aaa-second')], 2);
    expect(rows.map((r) => r.proposalId)).toEqual(['aaa-second', 'zzz-first']);
  });
});
