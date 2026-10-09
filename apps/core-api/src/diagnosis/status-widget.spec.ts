import { statusWidgetLines, statusWidgetSourceSeqs } from './status-widget';

describe('statusWidgetSourceSeqs (#1033)', () => {
  it('returns the hypothesis seq when one is set', () => {
    expect(
      statusWidgetSourceSeqs({ phase: 'investigating', findings: 0, hypothesis: 'x', proposal: '', hypothesisSeq: 23 }),
    ).toEqual([23]);
  });

  it('returns empty when no hypothesis seq is set', () => {
    expect(statusWidgetSourceSeqs({ phase: 'investigating', findings: 0, hypothesis: '', proposal: '' })).toEqual([]);
  });

  it('also carries the hypothesis the suggested fix rests on, once, when that is an earlier one', () => {
    const base = { phase: 'fix suggested', findings: 2, hypothesis: 'x', proposal: 'Raise the pool limit.' };
    expect(statusWidgetSourceSeqs({ ...base, hypothesisSeq: 23, proposalHypothesisSeq: 17 })).toEqual([23, 17]);
    expect(statusWidgetSourceSeqs({ ...base, hypothesisSeq: 23, proposalHypothesisSeq: 23 })).toEqual([23]);
  });

  it('ignores a leftover proposal hypothesis seq when no fix is shown', () => {
    expect(statusWidgetSourceSeqs({ phase: 'investigating', findings: 0, hypothesis: '', proposal: '', proposalHypothesisSeq: 17 })).toEqual([]);
  });
});

describe('statusWidgetLines', () => {
  it('shows a suggested fix line only when there is one', () => {
    const lines = (proposal: string) => statusWidgetLines({ phase: 'fix suggested', findings: 1, hypothesis: '', proposal }).map((l) => l.message);
    expect(lines('Raise the pool limit.')).toContain('Suggested fix (apply outside Landfall): Raise the pool limit.');
    expect(lines('').some((l) => l.startsWith('Suggested fix'))).toBe(false);
  });
});
