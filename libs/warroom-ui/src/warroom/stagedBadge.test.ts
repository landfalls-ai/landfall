import { stagedSourceSeqsFrom } from './stagedBadge';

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
