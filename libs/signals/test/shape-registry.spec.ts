// shape-registry.spec.ts, 20260906-204144-data-source-sdk (research R2/R3): the
// credential-free shape lookup the dashboard engine's WidgetExecutor wires in
// (`apps/core-api/src/dashboards/dashboards.module.ts`). A CloudWatch-shaped payload
// becomes a series only through `CloudWatchPlugin.toSeries`; an unknown source or a
// payload no adapter recognizes falls back to raw (`undefined`), never fabricated data.
import { shapeRawBySource, STATIC_SHAPE_BY_SOURCE } from '../src/plugins/shape-registry';

describe('shapeRawBySource', () => {
  it('shapes a CloudWatch GetMetricStatistics payload into a series', () => {
    const raw = { Label: '5xxErrorRate', Datapoints: [{ Timestamp: '2026-01-01T00:01:00.000Z', Average: 6.1 }] };
    const shaped = shapeRawBySource('cloudwatch', raw);
    expect(shaped?.series?.[0]?.label).toBe('5xxErrorRate');
    expect(shaped?.series?.[0]?.points).toHaveLength(1);
  });

  it('shapes a Loki streams payload into entries', () => {
    const raw = { data: { resultType: 'streams', result: [{ stream: { app: 'checkout' }, values: [['1735689600000000000', 'boom']] }] } };
    const shaped = shapeRawBySource('loki', raw);
    expect(shaped?.entries?.[0]?.line).toBe('boom');
  });

  it('falls back to raw (undefined) for a source with no registered adapter', () => {
    expect(shapeRawBySource('github', { anything: true })).toBeUndefined();
    expect(shapeRawBySource('remote', { anything: true })).toBeUndefined();
  });

  it('falls back to raw when the registered adapter recognizes nothing in the payload', () => {
    expect(shapeRawBySource('cloudwatch', { unrelated: true })).toBeUndefined();
  });

  it('never throws on a malformed payload', () => {
    expect(() => shapeRawBySource('cloudwatch', null)).not.toThrow();
    expect(shapeRawBySource('cloudwatch', null)).toBeUndefined();
  });

  it('covers every bundled source whose shaping needs no credential', () => {
    expect(Object.keys(STATIC_SHAPE_BY_SOURCE).sort()).toEqual(
      // specs/20261003-020000-k8s-cluster-agent: kubernetes shapes are pure functions of the agent's raw payload.
      ['azure-monitor', 'cloudwatch', 'coralogix', 'datadog', 'fake', 'gcp-monitoring', 'kubernetes', 'loki', 'mysql', 'prometheus'].sort(),
    );
  });
});
