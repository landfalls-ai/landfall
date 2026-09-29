// story.test.ts — one item's whole history, in order (spec 20260929-201526,
// FR-010, FR-011, FR-012).
import { buildItemStory, entrySentence, ruleSentence } from './story';
import { beacon, dana, demotedFinding, finding, inContextFinding, inContextProposal, removedFinding, restoredFinding, transitions, vic, waitingFinding, waitingProposal, rejectedProposal } from './fixtures';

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

  it('keeps a removed-then-restored item’s whole story in one list, with the restore reason', () => {
    const kinds = buildItemStory(restoredFinding).map((s) => s.kind);
    expect(kinds).toEqual(['proposed', 'accepted', 'vote', 'synced', 'challenged', 'removal-vote', 'removal-vote', 'removed', 'restored']);
    const removed = buildItemStory(restoredFinding).find((s) => s.kind === 'removed');
    expect(removed?.detail).toBe('wrong context');
    expect(buildItemStory(restoredFinding).find((s) => s.kind === 'restored')).toEqual(expect.objectContaining({ detail: 'partially right after all', actor: dana }));
  });

  it('shows a finding marked invalid after it entered (review finding 4)', () => {
    const steps = buildItemStory(demotedFinding, { transitions });
    expect(steps.map((s) => s.kind)).toEqual(['proposed', 'vote', 'accepted', 'marked-invalid', 'still-needed']);
    // Without the transitions the item would read as never having left.
    expect(buildItemStory(demotedFinding).some((s) => s.kind === 'marked-invalid')).toBe(false);
  });

  it('shows each removal only its own votes, each once (review finding 6)', () => {
    const early = { by: vic, stance: 'concur' as const, reason: 'old round', at: '2026-09-03T09:00:00.000Z' };
    const f = { ...restoredFinding, removals: [{ ...restoredFinding.removals[0], votes: [early, ...restoredFinding.removals[0].votes] }] };
    const votes = buildItemStory(f).filter((s) => s.kind === 'removal-vote');
    expect(votes.map((v) => v.detail)).toEqual(['timestamps disagree', 'same']);
  });

  it('names each agent that received it by its roster label (review finding 7)', () => {
    const synced = buildItemStory(inContextFinding, { agentLabels: new Map([['ai-1', 'Claude Code'], ['ai-2', 'Codex']]) }).find((s) => s.kind === 'synced');
    expect(synced?.syncs?.map((x) => x.agentLabel)).toEqual(['Claude Code', 'Codex']);
  });

  it('says whose vote the author’s posting counts as, naming the owner of an agent', () => {
    const posting = buildItemStory(removedFinding).find((s) => s.kind === 'posting');
    expect(posting?.text).toBe('Posting it counts as Vic Guest’s vote');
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
    const step = buildItemStory(inContextFinding, { openFlags: [{ by: vic, at: '2026-09-03T10:55:00.000Z', reason: 'origin-b resolves now' }] }).find((s) => s.kind === 'challenged');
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
