import { scopedParams, type TimeWindowKeys } from '../src/time-window';

const NOW = Date.parse('2026-07-27T10:00:00.000Z');
const ONE_HOUR = 60 * 60 * 1000;

describe('scopedParams', () => {
  it('returns params unchanged when no keys are declared', () => {
    const params = { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' };
    expect(scopedParams(params, undefined, NOW, ONE_HOUR)).toEqual(params);
  });

  it('overrides only the declared start/end keys, ISO-encoded', () => {
    const params = { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate' };
    const keys: TimeWindowKeys = { startParamKey: 'StartTime', endParamKey: 'EndTime', encoding: 'iso' };

    const result = scopedParams(params, keys, NOW, ONE_HOUR);

    expect(result).toEqual({
      Namespace: 'AWS/CloudFront',
      MetricName: '5xxErrorRate',
      StartTime: '2026-07-27T09:00:00.000Z',
      EndTime: '2026-07-27T10:00:00.000Z',
    });
    // original params object is untouched (no mutation).
    expect(params).not.toHaveProperty('StartTime');
  });

  it('encodes epoch_ms bounds as raw numbers', () => {
    const keys: TimeWindowKeys = { startParamKey: 'startTime', endParamKey: 'endTime', encoding: 'epoch_ms' };
    const result = scopedParams({}, keys, NOW, ONE_HOUR);
    expect(result).toEqual({ startTime: NOW - ONE_HOUR, endTime: NOW });
  });

  it('encodes epoch_s bounds as whole seconds', () => {
    const keys: TimeWindowKeys = { startParamKey: 'from', endParamKey: 'to', encoding: 'epoch_s' };
    const result = scopedParams({}, keys, NOW, ONE_HOUR);
    expect(result).toEqual({ from: (NOW - ONE_HOUR) / 1000, to: NOW / 1000 });
  });

  it('produces distinct bounds for different lookbacks off the same now', () => {
    const keys: TimeWindowKeys = { startParamKey: 'from', endParamKey: 'to', encoding: 'epoch_ms' };
    const fast = scopedParams({}, keys, NOW, ONE_HOUR);
    const slow = scopedParams({}, keys, NOW, 6 * ONE_HOUR);
    expect(fast['from']).not.toBe(slow['from']);
    expect(fast['to']).toBe(slow['to']); // both anchored to the same evaluation instant
  });
});
