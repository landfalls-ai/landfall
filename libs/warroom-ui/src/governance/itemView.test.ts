// itemView.test.ts — what a collapsed row says (spec 20260929-201526, FR-002,
// FR-012; review findings 4, 14, 15).
import { hhmm, itemView, needText, trailVoters } from './itemView';
import { demotedFinding, finding, inContextFinding, inContextProposal, rejectedProposal, removedFinding, restoredFinding, transitions, waitingFinding, waitingProposal } from './fixtures';

const ctx = { transitions, needsYou: new Set<string>() };

describe('itemView', () => {
  it('names who proposed, who voted and when it was accepted', () => {
    const v = itemView(inContextFinding, ctx);
    expect(v.word).toBe('In context');
    // Dana proposed it: her own support is the proposer mark, not a voter.
    expect(v.voters.map((x) => [x.by.displayName, x.stance])).toEqual([['Vic Guest', 'for']]);
    expect(v.outcome).toEqual({ kind: 'accepted', at: inContextFinding.entry!.at });
    expect(v.summary).toBe('Proposed by Dana Ops. For: Vic Guest. Accepted 10:30.');
  });

  it('reads "restored" for an item that came back (review finding 14)', () => {
    expect(itemView(restoredFinding, ctx).outcome).toEqual({ kind: 'restored', at: '2026-09-03T10:50:00.000Z' });
  });

  it('reads "removed" for an item voted out', () => {
    const v = itemView(removedFinding, ctx);
    expect(v.word).toBe('Removed');
    expect(v.outcome).toEqual({ kind: 'removed', at: '2026-09-03T10:42:00.000Z' });
  });

  it('reads "returned" for a finding marked invalid (review finding 4)', () => {
    expect(itemView(demotedFinding, ctx).outcome).toEqual({ kind: 'returned', at: '2026-09-03T10:14:00.000Z' });
    expect(itemView(demotedFinding, ctx).word).toBe('Waiting');
  });

  it('says "you" when the viewer’s vote is needed', () => {
    const v = itemView(waitingFinding, { ...ctx, needsYou: new Set(['finding:7']) });
    expect(v.word).toBe('Needs your vote');
    expect(v.outcome).toEqual({ kind: 'you' });
  });

  it('flags a tool-error taint before anything else', () => {
    expect(itemView(finding(9, { taintedByToolError: true }), ctx).outcome).toEqual({ kind: 'tool-error' });
  });

  it('marks a rejected proposal "Not accepted"', () => {
    expect(itemView(rejectedProposal, ctx).word).toBe('Not accepted');
  });

  it('keeps the author’s implied vote out of the voters', () => {
    expect(trailVoters(removedFinding).map((v) => v.by.displayName)).toEqual(['Dana Ops']);
  });
});

describe('needText (review finding 15)', () => {
  it('counts what a finding still needs, naming the author', () => {
    expect(needText(waitingFinding)).toBe('Needs 1 more person other than Dana Ops');
    expect(needText(finding(9, { positions: [] }))).toBe('Needs 2 people other than Dana Ops');
  });
  it('counts what a proposal still needs', () => {
    expect(needText(waitingProposal)).toBe('Needs 1 more of 3 people to agree');
  });
  it('names an open contest', () => {
    const contested = finding(9, { positions: [{ by: { displayName: 'Sam', kind: 'member', humanActorId: 'h-sam' }, position: 'oppose', at: '2026-09-03T10:07:00.000Z' }] });
    expect(needText(contested)).toBe('Needs 2 people other than Dana Ops · 1 said not relevant');
  });
  it('is undefined outside waiting', () => {
    expect(needText(inContextProposal)).toBeUndefined();
  });
});

describe('hhmm', () => {
  it('prints UTC hours and minutes', () => {
    expect(hhmm('2026-09-03T10:05:59.000Z')).toBe('10:05');
    expect(hhmm(undefined)).toBe('');
  });
});
