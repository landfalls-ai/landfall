import { sanitizeHypothesisEvidence } from './hypothesis-evidence';

describe('sanitizeHypothesisEvidence (#1032)', () => {
  it('strips a denied resource cited as evidence and marks it unsupported when nothing is left', () => {
    // The exact shape from incident 019fe682's own timeline (seq 23).
    const hypothesis = {
      statement: 'The CloudFront distribution E123 may be experiencing a high rate of 5xx errors.',
      evidence: ['cloudwatch/alarms'],
      confidence: 0.5,
    };
    const denied = new Set(['cloudwatch/alarms']);

    const result = sanitizeHypothesisEvidence(hypothesis, denied);

    expect(result.evidence).toEqual([]);
    expect(result.evidenceDenied).toEqual(['cloudwatch/alarms']);
    expect(result.unsupported).toBe(true);
    // The statement/confidence themselves are untouched — only evidence is filtered.
    expect(result.statement).toBe(hypothesis.statement);
    expect(result.confidence).toBe(0.5);
  });

  it('keeps a real, non-denied resource and drops only the denied one', () => {
    const hypothesis = {
      statement: 'Origin latency spiked after the 14:32 deploy.',
      evidence: ['origin/p99', 'cloudwatch/alarms', 'deploy/changes'],
    };
    const denied = new Set(['cloudwatch/alarms']);

    const result = sanitizeHypothesisEvidence(hypothesis, denied);

    expect(result.evidence).toEqual(['origin/p99', 'deploy/changes']);
    expect(result.evidenceDenied).toEqual(['cloudwatch/alarms']);
    expect(result.unsupported).toBeUndefined();
  });

  it('passes a hypothesis through untouched when no cited resource was denied', () => {
    const hypothesis = { statement: 'x', evidence: ['origin/p99'] };
    const result = sanitizeHypothesisEvidence(hypothesis, new Set(['cloudwatch/alarms']));
    expect(result).toEqual(hypothesis);
  });

  it('passes a hypothesis through untouched when nothing has been denied this run', () => {
    const hypothesis = { statement: 'x', evidence: ['cloudwatch/alarms'] };
    const result = sanitizeHypothesisEvidence(hypothesis, new Set());
    expect(result).toBe(hypothesis);
  });

  it('does not choke on a missing or non-array evidence field', () => {
    const denied = new Set(['cloudwatch/alarms']);
    expect(sanitizeHypothesisEvidence({ statement: 'x' }, denied)).toEqual({ statement: 'x' });
    expect(sanitizeHypothesisEvidence({ statement: 'x', evidence: 'not-an-array' }, denied)).toEqual({
      statement: 'x',
      evidence: 'not-an-array',
    });
  });

  it('ignores non-string evidence entries rather than crashing on them', () => {
    const hypothesis = { evidence: ['cloudwatch/alarms', 42, null, { resource: 'x' }] };
    const result = sanitizeHypothesisEvidence(hypothesis, new Set(['cloudwatch/alarms']));
    expect(result.evidence).toEqual([42, null, { resource: 'x' }]);
    expect(result.evidenceDenied).toEqual(['cloudwatch/alarms']);
  });
});
