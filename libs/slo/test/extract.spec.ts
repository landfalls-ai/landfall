import { extractWindowSample, sumField } from '../src/extract';

describe('sumField', () => {
  it('sums a flat numeric field', () => {
    expect(sumField({ Errors: 4 }, 'Errors')).toBe(4);
  });

  it('sums an array-flattened path (Datapoints[].SampleCount)', () => {
    const raw = { Datapoints: [{ SampleCount: 10 }, { SampleCount: 20 }, { SampleCount: 5 }] };
    expect(sumField(raw, 'Datapoints[].SampleCount')).toBe(35);
  });

  it('resolves to 0 for a missing path rather than throwing', () => {
    expect(sumField({ Foo: 1 }, 'Datapoints[].SampleCount')).toBe(0);
    expect(sumField(undefined, 'Datapoints[].SampleCount')).toBe(0);
  });
});

describe('extractWindowSample', () => {
  it('extracts total/bad from a raw provider-shaped payload', () => {
    const read = {
      raw: { Datapoints: [{ SampleCount: 100, Errors: 2 }, { SampleCount: 50, Errors: 1 }] },
    };
    const sample = extractWindowSample(read, 'Datapoints[].SampleCount', 'Datapoints[].Errors');
    expect(sample).toEqual({ total: 150, bad: 3 });
  });

  it('returns null when the underlying read was partial (never fabricates a sample)', () => {
    const read = { raw: undefined, partial: true };
    expect(extractWindowSample(read, 'Datapoints[].SampleCount', 'Datapoints[].Errors')).toBeNull();
  });
});
