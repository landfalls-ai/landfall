import { OPERATION_WINDOWS, applyWindow, stepSecondsFor, windowDescriptorFor } from '../src';
import { CloudWatchPlugin } from '../src/plugins/cloudwatch/cloudwatch.plugin';
import { DatadogPlugin } from '../src/plugins/datadog/datadog.plugin';
import { PrometheusPlugin } from '../src/plugins/prometheus/prometheus.plugin';
import { LokiPlugin } from '../src/plugins/loki/loki.plugin';
import { CoralogixPlugin } from '../src/plugins/coralogix/coralogix.plugin';
import { GrafanaPlugin } from '../src/plugins/grafana/grafana.plugin';

const FROM = Date.parse('2026-09-04T14:00:00Z');
const TO = Date.parse('2026-09-04T15:00:00Z');

describe('operation windows (feature 20260904-130050)', () => {
  it('every window entry names an operation its plugin advertises, with the same param names', () => {
    const plugins: Record<string, { operations(): Array<{ operation: string; params: Record<string, string> }> }> = {
      cloudwatch: Object.create(CloudWatchPlugin.prototype),
      datadog: Object.create(DatadogPlugin.prototype),
      prometheus: Object.create(PrometheusPlugin.prototype),
      loki: Object.create(LokiPlugin.prototype),
      coralogix: Object.create(CoralogixPlugin.prototype),
      grafana: Object.create(GrafanaPlugin.prototype),
    };
    for (const [source, ops] of Object.entries(OPERATION_WINDOWS)) {
      const advertised = plugins[source].operations();
      for (const [operation, spec] of Object.entries(ops)) {
        const d = advertised.find((o) => o.operation === operation);
        expect(d).toBeDefined();
        expect(Object.keys(d!.params)).toEqual(expect.arrayContaining([spec.start, spec.end]));
      }
    }
  });

  it('encodes bounds in each provider vocabulary and never keeps a caller-supplied bound', () => {
    const cw = applyWindow(windowDescriptorFor('cloudwatch', 'getMetricStatistics'), { Namespace: 'AWS/CloudFront', StartTime: 'yesterday' }, { fromMs: FROM, toMs: TO });
    expect(cw.StartTime).toEqual(new Date(FROM));
    expect(cw.EndTime).toEqual(new Date(TO));
    expect(cw.Period).toBe(60);
    expect(cw.Namespace).toBe('AWS/CloudFront');
    expect(applyWindow(windowDescriptorFor('cloudwatch', 'filterLogEvents'), {}, { fromMs: FROM, toMs: TO })).toMatchObject({ startTime: FROM, endTime: TO });
    expect(applyWindow(windowDescriptorFor('datadog', 'queryMetrics'), {}, { fromMs: FROM, toMs: TO })).toMatchObject({ from: FROM / 1000, to: TO / 1000 });
    expect(applyWindow(windowDescriptorFor('datadog', 'listLogs'), {}, { fromMs: FROM, toMs: TO })).toMatchObject({ from: '2026-09-04T14:00:00.000Z' });
    expect(applyWindow(windowDescriptorFor('prometheus', 'rangeQuery'), { promql: 'up' }, { fromMs: FROM, toMs: TO })).toMatchObject({ start: '2026-09-04T14:00:00.000Z', step: '10s', promql: 'up' });
    expect(applyWindow(windowDescriptorFor('loki', 'queryRange'), {}, { fromMs: FROM, toMs: TO })).toMatchObject({ start: `${FROM}000000` });
    expect(applyWindow(windowDescriptorFor('coralogix', 'query'), {}, { fromMs: FROM, toMs: TO })).toMatchObject({ endDate: '2026-09-04T15:00:00.000Z' });
  });

  it('leaves params untouched for operations without a window', () => {
    const p = { TargetGroupArn: 'x' };
    expect(applyWindow(windowDescriptorFor('cloudwatch', 'describeTargetHealth'), p, { fromMs: FROM, toMs: TO })).toBe(p);
  });

  it('respects a requested step and the CloudWatch 60s floor', () => {
    expect(stepSecondsFor({ fromMs: FROM, toMs: TO }, 60)).toBe(60);
    expect(applyWindow(windowDescriptorFor('prometheus', 'rangeQuery'), { step: '5m' }, { fromMs: FROM, toMs: TO }).step).toBe('5m');
  });
});
