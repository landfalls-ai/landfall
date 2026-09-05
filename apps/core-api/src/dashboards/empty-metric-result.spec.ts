// Feature 20260904-130050: a metric read with no datapoints is "no data", never a zero.
import { isEmptyMetricResult } from './dashboards.engine';

describe('isEmptyMetricResult', () => {
  it('is empty when the series set has no points and the flat series is empty', () => {
    expect(isEmptyMetricResult('stat', { series: [], shape: 'metric-series', seriesSet: [{ points: [] }] })).toBe(true);
    expect(isEmptyMetricResult('chart', { series: [], shape: 'metric-series' })).toBe(true);
    expect(isEmptyMetricResult('geo', { series: [], seriesSet: [] })).toBe(true);
  });
  it('is not empty once any point exists', () => {
    expect(isEmptyMetricResult('stat', { series: [6], shape: 'metric-series', seriesSet: [{ points: [{}] }] })).toBe(false);
    expect(isEmptyMetricResult('chart', { series: [], seriesSet: [{ points: [] }, { points: [{}] }] })).toBe(false);
  });
  it('never applies to log/event shapes or planner-shaped payloads', () => {
    expect(isEmptyMetricResult('logView', { series: [], shape: 'log-events', shaped: { lines: [] } })).toBe(false);
    expect(isEmptyMetricResult('table', { series: [], shape: 'metric-list', shaped: { columns: [], rows: [] } })).toBe(false);
  });
});
