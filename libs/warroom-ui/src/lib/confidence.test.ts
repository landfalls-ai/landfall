import { CONFIDENCE_LABELS, confidenceLevel } from './confidence';

describe('confidenceLevel (R4 ladder)', () => {
  it('maps numeric confidence by the four thresholds', () => {
    expect(confidenceLevel(0)).toBe('observation');
    expect(confidenceLevel(0.24)).toBe('observation');
    expect(confidenceLevel(0.25)).toBe('pattern-match');
    expect(confidenceLevel(0.49)).toBe('pattern-match');
    expect(confidenceLevel(0.5)).toBe('supported');
    expect(confidenceLevel(0.74)).toBe('supported');
    expect(confidenceLevel(0.75)).toBe('validated');
    expect(confidenceLevel(1)).toBe('validated');
  });

  it('maps the edge low|medium|high words', () => {
    expect(confidenceLevel('low')).toBe('observation');
    expect(confidenceLevel('medium')).toBe('supported');
    expect(confidenceLevel('high')).toBe('validated');
  });

  it('treats a missing or malformed value as an observation', () => {
    expect(confidenceLevel(null)).toBe('observation');
    expect(confidenceLevel(undefined)).toBe('observation');
    expect(confidenceLevel(Number.NaN)).toBe('observation');
    expect(confidenceLevel('bogus' as never)).toBe('observation');
  });

  it('ruledOut wins over any input', () => {
    expect(confidenceLevel(0.99, { ruledOut: true })).toBe('ruled-out');
    expect(confidenceLevel('high', { ruledOut: true })).toBe('ruled-out');
    expect(confidenceLevel(undefined, { ruledOut: true })).toBe('ruled-out');
    expect(confidenceLevel(0.99, { ruledOut: false })).toBe('validated');
  });

  it('has a human label for every level and none is a percentage', () => {
    expect(Object.keys(CONFIDENCE_LABELS).sort()).toEqual(
      ['observation', 'pattern-match', 'ruled-out', 'supported', 'validated'],
    );
    for (const label of Object.values(CONFIDENCE_LABELS)) expect(label).not.toMatch(/%/);
    expect(CONFIDENCE_LABELS.supported).toBe('supported by context');
    expect(CONFIDENCE_LABELS['pattern-match']).toBe('pattern match');
  });
});
