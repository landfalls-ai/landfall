// story.test.ts — one item's whole history, in order (spec 20260929-201526,
// FR-010, FR-011, FR-012).
import { buildItemStory, entrySentence, ruleSentence } from './story';
import { beacon, dana, finding, inContextFinding, inContextProposal, removedFinding, waitingFinding, waitingProposal, rejectedProposal } from './fixtures';
import type { ContextItemVetting } from '../api/vetting';

describe('buildItemStory', () => {
  it('tells an accepted finding in time order, each vote once (FR-010, FR-011)', () => {
    const steps = buildItemStory(inContextFinding);
    expect(steps.map((s) => s.kind)).toEqual(['proposed', 'vote', 'vote', 'verification', 'accepted', 'synced']);
    expect(steps.filter((s) => s.kind === 'vote').map((s) => [s.actor?.displayName, s.stance, s.detail])).toEqual([
      ['Vic Guest', 'for', 'reproduced with dig'],
      ['Dana Ops', 'for', undefined],
    ]);
    expect(steps.find((s) => s.kind === 'accepted')?.detail).toBe('2 people confirmed it');
  });

  it('folds pulls into one step naming each member’s agent once', () => {
    const synced = buildItemStory(inContextFinding).find((s) => s.kind === 'synced');
    expect(synced?.syncs?.map((x) => [x.member.displayName, x.channel])).toEqual([
      ['Dana Ops', 'agent-session'],
      ['Vic Guest', 'edge-companion'],
    ]);
  });

  it('marks agent evidence as not counted', () => {
    const ev = buildItemStory(waitingProposal).find((s) => s.kind === 'evidence');
    expect(ev).toEqual(expect.objectContaining({ counts: false, stance: 'for', actor: beacon }));
    expect(ev?.detail).toContain('85% confident');
    expect(ev?.detail).toContain('3 artifacts examined');
  });

  it('keeps a removed-then-restored item’s whole story in one list', () => {
    const kinds = buildItemStory(removedFinding).map((s) => s.kind);
    expect(kinds).toEqual(['proposed', 'accepted', 'vote', 'synced', 'challenged', 'removal-vote', 'removal-vote', 'removed', 'restored']);
    const removed = buildItemStory(removedFinding).find((s) => s.kind === 'removed');
    expect(removed?.detail).toBe('wrong context');
  });

  it('ends a waiting item with what is still needed, as a sentence (FR-012)', () => {
    const last = buildItemStory(waitingFinding).at(-1);
    expect(last).toEqual(expect.objectContaining({ kind: 'still-needed' }));
    expect(last?.text).toBe('Waiting. Accepted once 2 people other than Dana Ops confirm, one of them an organization member');
  });

  it('says a tainted item cannot be accepted', () => {
    const last = buildItemStory(finding(8, { taintedByToolError: true })).at(-1);
    expect(last?.text).toMatch(/failed tool call/);
  });

  it('shows the author’s implied vote as counting', () => {
    const f = finding(9, { positions: [{ by: dana, position: 'support', at: '2026-09-03T10:05:00.000Z', byPosting: true }] });
    expect(buildItemStory(f)[1]).toEqual(expect.objectContaining({ kind: 'posting', counts: true }));
  });

  it('shows an open challenge on an item still in context (research R1)', () => {
    const challenge: ContextItemVetting = {
      targetSeq: 25,
      targetKind: 'finding' as ContextItemVetting['targetKind'],
      poster: { humanActorId: 'h-dana', agentInstanceId: '' },
      state: 'flagged',
      tally: { targetSeq: 25, concur: 1, dissent: 0, net: 1 } as ContextItemVetting['tally'],
      flags: [{ reason: 'origin-b resolves now', actor: { humanActorId: 'h-vic', agentInstanceId: '', displayName: 'Vic Guest', kind: 'guest' }, selfRetraction: false, at: '2026-09-03T10:55:00.000Z' }],
    };
    const step = buildItemStory(inContextFinding, challenge).find((s) => s.kind === 'challenged');
    expect(step).toEqual(expect.objectContaining({ detail: 'origin-b resolves now', actor: expect.objectContaining({ displayName: 'Vic Guest' }) }));
  });

  it('closes a rejected proposal with "Not accepted"', () => {
    expect(buildItemStory(rejectedProposal).at(-1)?.text).toBe('Not accepted');
  });
});

describe('sentences', () => {
  it('states a majority rule and a majority entry', () => {
    expect(ruleSentence(inContextProposal.bar)).toBe('Accepted once 2 of 3 people in the room agree');
    expect(entrySentence(inContextProposal.entry!)).toBe('2 of 3 people in the room agreed (2 needed)');
  });
  it('names the admin’s reason on a direct admission', () => {
    expect(entrySentence({ ...inContextFinding.entry!, reason: 'human-override', overrideReason: 'verified by hand' })).toBe('Admitted directly by an admin: “verified by hand”');
  });
});
