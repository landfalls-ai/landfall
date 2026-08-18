// code-ref.spec.ts — feature 20260818 (GitHub source-control integration).
// A regression guard for review finding M7: contributionEvent()'s
// 'finding'/'note' arms whitelist fields (they don't spread the caller's
// body), so codeRef needed an explicit pass-through — this proves it's
// there, mirroring note-kind.spec.ts's own structure.
import { contributionEvent, type ActorRef } from '../src';

const A: ActorRef = { humanActorId: 'user-a', agentInstanceId: 'agent-a1', edgeAgentLabel: 'Claude Code', displayName: 'Ada', kind: 'member' };

const CODE_REF = {
  provider: 'github' as const,
  owner: 'acme',
  repo: 'checkout',
  ref: 'a1b2c3d',
  path: 'src/checkout.ts',
  lineStart: 42,
  permalink: 'https://github.com/acme/checkout/blob/a1b2c3d/src/checkout.ts#L42',
};

describe('codeRef pass-through on edge.finding (feature 20260818)', () => {
  it('a finding with a codeRef carries it through untouched', () => {
    const ev = contributionEvent(A, '2026-08-18T07:00:00Z', 'finding', { text: 'root cause is this line', codeRef: CODE_REF });
    expect(ev.payload.codeRef).toEqual(CODE_REF);
  });

  it('a note with a codeRef carries it through untouched too (same event type as finding)', () => {
    const ev = contributionEvent(A, '2026-08-18T07:00:00Z', 'note', { text: 'fyi', codeRef: CODE_REF });
    expect(ev.payload.codeRef).toEqual(CODE_REF);
    expect(ev.payload.contributionKind).toBe('note');
  });

  it('an infrastructure finding with no codeRef stays exactly as before (byte-compatible)', () => {
    const ev = contributionEvent(A, '2026-08-18T07:00:00Z', 'finding', { text: 'origin 502s' });
    expect(ev.payload.codeRef).toBeUndefined();
  });
});
