// needs.test.ts — the needs-your-vote set and open challenges (spec
// 20260929-201526, FR-017, FR-024; review findings 1 and 8).
import { needsYou, openChallenge } from './needs';
import { inContextFinding, restoredFinding, view, waitingFinding, waitingProposal } from './fixtures';
import type { AwaitedVote, ContextItemVetting } from '../api/vetting';

const awaited = (claimSeq: number): AwaitedVote => ({
  claimSeq,
  class: 'observation',
  statement: '',
  authoredBy: 'Dana Ops',
  authorIsAgent: false,
  at: '2026-09-03T10:05:00.000Z',
  positionsSoFar: 1,
  stale: false,
});

function vetting(over: Partial<ContextItemVetting> = {}): ContextItemVetting {
  return {
    targetSeq: 25,
    targetKind: 'finding' as ContextItemVetting['targetKind'],
    poster: { humanActorId: 'h-dana', agentInstanceId: '' },
    state: 'flagged',
    tally: { targetSeq: 25, concur: 2, dissent: 1, net: 1 } as ContextItemVetting['tally'],
    flags: [{ reason: 'origin-b resolves now', actor: { humanActorId: 'h-vic', agentInstanceId: '', displayName: 'Vic Guest', kind: 'guest' }, selfRetraction: false, at: '2026-09-03T10:55:00.000Z' }],
    votes: [{ stance: 'dissent', actor: { humanActorId: 'h-sam', agentInstanceId: '', displayName: 'Sam', kind: 'member' }, at: '2026-09-03T10:56:00.000Z' }],
    history: [],
    ...over,
  };
}

describe('needsYou (FR-024)', () => {
  it('lists the awaited findings and the proposals the viewer has not voted on, oldest first', () => {
    const got = needsYou(view, [awaited(7)], 'h-sam').map((i) => i.statement);
    expect(got).toEqual([waitingFinding.statement, waitingProposal.statement]);
  });
  it('drops a proposal the viewer already voted on and the viewer’s own claims', () => {
    // Dana voted on the waiting proposal and authored the waiting finding.
    expect(needsYou(view, [awaited(7)], 'h-dana')).toEqual([]);
  });
  it('is empty when the host does not know the viewer (review finding 8)', () => {
    expect(needsYou(view, [awaited(7)], undefined)).toEqual([]);
  });
});

describe('openChallenge (FR-017, review finding 1)', () => {
  it('shows a challenge on an item in context, with the server’s counts and the viewer’s vote', () => {
    const c = openChallenge(inContextFinding, vetting(), 'h-sam');
    expect(c).toEqual(expect.objectContaining({ toRemove: 2, toKeep: 1, mine: 'keep' }));
    expect(c?.flags.map((f) => [f.by.displayName, f.reason])).toEqual([['Vic Guest', 'origin-b resolves now']]);
  });
  it('is null without a vetting entry, or once the item is removed', () => {
    expect(openChallenge(inContextFinding, undefined)).toBeNull();
    expect(openChallenge(inContextFinding, vetting({ state: 'quarantined' }))).toBeNull();
  });
  it('ignores flags raised before the latest restore', () => {
    // restoredFinding was restored at 10:50; its old flag (10:38) is closed.
    const old = vetting({ targetSeq: 3, state: 'restored', flags: [{ ...vetting().flags[0], at: '2026-09-03T10:38:00.000Z' }] });
    expect(openChallenge(restoredFinding, old)).toBeNull();
    const again = vetting({ targetSeq: 3, state: 'restored', flags: [...old.flags, { ...vetting().flags[0], at: '2026-09-03T10:58:00.000Z' }] });
    expect(openChallenge(restoredFinding, again)?.flags).toHaveLength(1);
  });
});
