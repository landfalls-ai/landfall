// note-kind.spec.ts — feature 20260817-095429: a `note` contribution is stored as
// the SAME `edge.finding` event type as a finding (every existing reader keeps
// working) with one additive marker, `contributionKind: 'note'`, that lives on a
// field distinct from the participant `kind` base() already stamps.
import { CONTRIBUTION_KINDS, EDGE_EVENT_TYPES, contributionEvent, type ActorRef } from '../src';

const A: ActorRef = { humanActorId: 'user-a', agentInstanceId: 'agent-a1', edgeAgentLabel: 'Claude Code', displayName: 'Ada', kind: 'member' };

describe('note contribution kind', () => {
  it('is an accepted kind', () => {
    expect(CONTRIBUTION_KINDS).toContain('note');
    expect(CONTRIBUTION_KINDS).toContain('finding');
  });

  it('a note is an edge.finding with contributionKind=note and the participant kind untouched', () => {
    const ev = contributionEvent(A, '2026-08-17T07:00:00Z', 'note', { text: '@jhonny re "what is the issue?"' });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.finding);
    expect(ev.payload.contributionKind).toBe('note');
    expect(ev.payload.kind).toBe('member');
    expect(ev.payload.text).toBe('@jhonny re "what is the issue?"');
    expect(ev.payload.displayName).toBe('Ada');
  });

  it('a finding carries no marker (today\'s behaviour, byte-compatible)', () => {
    const ev = contributionEvent(A, '2026-08-17T07:00:00Z', 'finding', { text: 'root cause' });
    expect(ev.type).toBe(EDGE_EVENT_TYPES.finding);
    expect('contributionKind' in ev.payload).toBe(false);
  });
});
