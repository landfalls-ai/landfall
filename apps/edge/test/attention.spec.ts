// attention.spec.ts — the daemon's attention fold
// (specs/20260914-090029-edge-desktop-parity, T040; data-model §6).
import { projectProposals } from '@landfall/vetting';

import { foldAttention, proposalsAwaiting } from '../src/daemon/attention';

const ME = 'human-me';
const THEM = 'human-them';

function opened(seq: number, proposalId: string, statement = `Proposal ${proposalId}`): { seq: number; type: string; payload: Record<string, unknown> } {
  return {
    seq,
    type: 'proposal.opened',
    payload: { proposalId, statement, subject: 'svc:api', humanActorId: THEM, displayName: 'Them', kind: 'member' },
  };
}

function voted(seq: number, proposalId: string, humanActorId: string, position: 'support' | 'oppose' = 'support'): {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
} {
  return {
    seq,
    type: 'proposal.voted',
    payload: { proposalId, position, humanActorId, displayName: humanActorId, kind: 'member' },
  };
}

describe('foldAttention', () => {
  it('a proposal awaiting this responder counts; one they already voted on does not', () => {
    const entries = [opened(1, 'p1'), opened(2, 'p2'), voted(3, 'p2', ME)];
    const fold = foldAttention({ incidentId: 'i', slug: 'acme', entries, viewerHumanActorId: ME, pendingDeliveries: [] });
    expect(fold.votesWaiting).toEqual([{ incidentId: 'i', slug: 'acme', proposalId: 'p1', statement: 'Proposal p1' }]);
  });

  it("somebody else's vote does not count as mine, and an agent signal never does", () => {
    const entries = [
      opened(1, 'p1'),
      voted(2, 'p1', THEM),
      { seq: 3, type: 'proposal.signal', payload: { proposalId: 'p1', position: 'support', confidence: 0.9, examinedArtifacts: [], agentInstanceId: 'agent-1', displayName: 'Beacon', kind: 'agent' } },
    ];
    const fold = foldAttention({ incidentId: 'i', slug: 'acme', entries, viewerHumanActorId: ME, pendingDeliveries: [] });
    expect(fold.votesWaiting.map((v) => v.proposalId)).toEqual(['p1']);
  });

  it('a decided or withdrawn proposal is not waiting on anyone', () => {
    const entries = [
      opened(1, 'p1'),
      { seq: 2, type: 'proposal.withdrawn', payload: { proposalId: 'p1' } },
      opened(3, 'p2'),
      { seq: 4, type: 'proposal.decided', payload: { proposalId: 'p2', verdict: 'accepted', denominator: { size: 1, at: 'x', humanActorIds: [THEM] } } },
    ];
    const fold = foldAttention({ incidentId: 'i', slug: 'acme', entries, viewerHumanActorId: ME, pendingDeliveries: [] });
    expect(fold.votesWaiting).toEqual([]);
  });

  it('with no known viewer nothing is awaiting anyone — never a guess', () => {
    const fold = foldAttention({ incidentId: 'i', slug: 'acme', entries: [opened(1, 'p1')], viewerHumanActorId: null, pendingDeliveries: [] });
    expect(fold.votesWaiting).toEqual([]);
  });

  it('seen marks exclude what the page already showed', () => {
    const fold = foldAttention({
      incidentId: 'i',
      slug: 'acme',
      entries: [opened(1, 'p1'), opened(2, 'p2')],
      viewerHumanActorId: ME,
      pendingDeliveries: [],
      seenProposalIds: ['p1'],
    });
    expect(fold.votesWaiting.map((v) => v.proposalId)).toEqual(['p2']);
  });

  it('counts deliveries that surface on their own, not available-on-read ones', () => {
    const fold = foldAttention({
      incidentId: 'i',
      slug: 'acme',
      entries: [],
      viewerHumanActorId: ME,
      pendingDeliveries: [{ tier: 'interrupt' }, { tier: 'next-turn' }, { tier: 'available-on-read' }, { tier: 'suppressed' }],
    });
    expect(fold.urgentDeliveries).toBe(2);
  });

  it('agrees with the lib projection on the same mirror (the badge and the page never disagree)', () => {
    // The page derives "awaiting my vote" from `projectProposals` too
    // (`libs/warroom-ui`'s governance surface); both read the same fold, so
    // the numbers the Dock badge shows are the numbers the page shows.
    const entries = [opened(1, 'p1'), opened(2, 'p2'), voted(3, 'p2', ME), opened(4, 'p3'), voted(5, 'p3', THEM)];
    const proposals = projectProposals(entries);
    const expected = proposals
      .filter((p) => p.state === 'open' && !p.votes.some((v) => v.actor.humanActorId === ME))
      .map((p) => p.proposalId)
      .sort();
    expect(proposalsAwaiting(proposals, ME).map((p) => p.proposalId).sort()).toEqual(expected);
    expect(expected).toEqual(['p1', 'p3']);
  });
});
