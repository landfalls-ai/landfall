import { statusWidgetSourceSeqs } from './status-widget';

describe('statusWidgetSourceSeqs (#1033)', () => {
  it('returns the hypothesis seq when one is set', () => {
    expect(
      statusWidgetSourceSeqs({ phase: 'investigating', findings: 0, hypothesis: 'x', proposal: '', hypothesisSeq: 23 }),
    ).toEqual([23]);
  });

  it('returns empty when no hypothesis seq is set', () => {
    expect(statusWidgetSourceSeqs({ phase: 'investigating', findings: 0, hypothesis: '', proposal: '' })).toEqual([]);
  });
});
