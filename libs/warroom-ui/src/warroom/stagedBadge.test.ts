import { claimsBySourceSeq, sourcedClaims, stagedSourceSeqsFrom } from './stagedBadge';

describe('stagedSourceSeqsFrom (feature 20260904-095747, D1)', () => {
  it('names the edge rows that are sources of still-staged claims', () => {
    const set = stagedSourceSeqsFrom({
      staged: [
        { provenance: [{ sourceType: 'finding', sourceSeq: 5 }, { sourceType: 'chat', sourceSeq: 6 }] },
        { provenance: [{ sourceType: 'hypothesis', sourceSeq: 9 }] },
        { provenance: [] },
      ],
    });
    expect([...set].sort()).toEqual([5, 9]);
  });
  it('never badges a source an admitted claim already cites, even if a later staged claim cites it too', () => {
    const set = stagedSourceSeqsFrom({
      staged: [{ provenance: [{ sourceType: 'finding', sourceSeq: 10 }, { sourceType: 'finding', sourceSeq: 11 }] }],
      admitted: [{ provenance: [{ sourceType: 'finding', sourceSeq: 10 }] }],
    });
    expect([...set]).toEqual([11]);
  });
  it('is empty when nothing is staged', () => {
    expect(stagedSourceSeqsFrom({}).size).toBe(0);
    expect(stagedSourceSeqsFrom({ staged: [] }).size).toBe(0);
  });
});


describe('claimsBySourceSeq (room-trust fixes, 2026-09-28)', () => {
  const staged = (seq: number, sourceSeq: number) => ({
    seq,
    type: 'claim.staged',
    payload: { provenance: [{ sourceType: 'finding', sourceSeq }], humanActorId: 'u1', agentInstanceId: 'a1', kind: 'agent' },
  });
  it('folds only claims whose source row is in the stream', () => {
    const events = [{ seq: 1, type: 'edge.finding', payload: {} }, staged(2, 1), staged(3, 99)];
    expect([...sourcedClaims(events).keys()]).toEqual([2]);
  });
  it('staged, admitted, ruled out, and pass-through (gate off: admitted with no decision event)', () => {
    const base = [{ seq: 1, type: 'edge.finding', payload: {} }, staged(2, 1)];
    expect(claimsBySourceSeq(base).get(1)?.state).toBe('staged');
    expect(claimsBySourceSeq(base, new Set([2])).get(1)?.state).toBe('pass-through');
    const admitted = [...base, { seq: 3, type: 'claim.admitted', payload: { claimSeq: 2, trigger: 'bar-met' } }];
    expect(claimsBySourceSeq(admitted).get(1)?.state).toBe('admitted');
    const demoted = [...admitted, { seq: 4, type: 'claim.demoted', payload: { claimSeq: 2 } }];
    expect(claimsBySourceSeq(demoted).get(1)?.state).toBe('ruled-out');
  });
  it('an admitted claim wins over a newer staged one citing the same row', () => {
    const events = [
      { seq: 1, type: 'edge.finding', payload: {} },
      staged(2, 1),
      { seq: 3, type: 'claim.admitted', payload: { claimSeq: 2, trigger: 'bar-met' } },
      staged(4, 1),
    ];
    expect(claimsBySourceSeq(events).get(1)).toMatchObject({ claimSeq: 2, state: 'admitted' });
  });
  it("names who admitted it without the author's side: the author's person, or a person author's own agent", () => {
    const vote = (seq: number, claimSeq: number, who: Record<string, unknown>) => ({ seq, type: 'claim.corroborated', payload: { claimSeq, position: 'corroborate', ...who } });
    const dana = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana', kind: 'member' };
    const danasAgent = { humanActorId: 'u-dana', agentInstanceId: 'a-dana', displayName: 'Claude Code', kind: 'agent' };
    const lee = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee', kind: 'member' };
    const admitted = (seq: number, claimSeq: number) => ({ seq, type: 'claim.admitted', payload: { claimSeq, trigger: 'bar-met' } });

    // Dana's agent shared the finding: Dana's own vote is not a voucher.
    const byAgent = [
      { seq: 1, type: 'edge.finding', payload: {} },
      { seq: 2, type: 'claim.staged', payload: { provenance: [{ sourceType: 'finding', sourceSeq: 1 }], ...danasAgent } },
      vote(3, 2, dana),
      vote(4, 2, lee),
      admitted(5, 2),
    ];
    expect(claimsBySourceSeq(byAgent).get(1)?.admittedBy).toEqual(['Lee']);

    // 2026-09-29: Dana staged it by hand citing the row: her own agent is not one either.
    const byPerson = [
      { seq: 1, type: 'edge.finding', payload: {} },
      { seq: 2, type: 'claim.staged', payload: { provenance: [{ sourceType: 'finding', sourceSeq: 1 }], ...dana } },
      vote(3, 2, danasAgent),
      vote(4, 2, lee),
      admitted(5, 2),
    ];
    expect(claimsBySourceSeq(byPerson).get(1)?.admittedBy).toEqual(['Lee']);
  });
});
