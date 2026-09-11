// window.spec.ts, feature 20260904-130050 (canvas widgets v3), rewritten by
// 20260906-204144-data-source-sdk (T013): the window vocabulary now lives on each plugin's
// own `static readonly WINDOWS` (research R1), registered at module load. This spec holds
// every plugin to the same two rules: a window entry names an advertised operation with the
// same param names, and every descriptor whose params include the plugin's declared
// start/end names carries that window. `applyWindow`/`stepSecondsFor` are unchanged.
import { applyWindow, registeredWindowSources, stepSecondsFor, windowDescriptorFor, type OperationDescriptor, type WindowSpec } from '../src';
import { CloudWatchPlugin } from '../src/plugins/cloudwatch/cloudwatch.plugin';
import { DatadogPlugin } from '../src/plugins/datadog/datadog.plugin';
import { PrometheusPlugin } from '../src/plugins/prometheus/prometheus.plugin';
import { LokiPlugin } from '../src/plugins/loki/loki.plugin';
import { CoralogixPlugin } from '../src/plugins/coralogix/coralogix.plugin';
import { GrafanaPlugin } from '../src/plugins/grafana/grafana.plugin';
// 641-cortex-xdr-integration (epic #641, M1): listAlerts/listIncidents both take a
// creation_time window, declared as static WINDOWS (a deliberate choice — unlike e.g.
// Sentry, which declares none).
import { CortexXdrPlugin } from '../src/plugins/cortex-xdr/cortex-xdr.plugin';
import { FakeSourcePlugin } from '../src/plugins/fake/fake.plugin';
// epic #275
import { AzureMonitorPlugin } from '../src/plugins/azure-monitor/azure-monitor.plugin';
import { GcpMonitoringPlugin } from '../src/plugins/gcp-monitoring/gcp-monitoring.plugin';

const FROM = Date.parse('2026-09-04T14:00:00Z');
const TO = Date.parse('2026-09-04T15:00:00Z');

interface WindowedPluginClass {
  WINDOWS: Record<string, WindowSpec>;
  prototype: { operations(): OperationDescriptor[] };
}

/** Every plugin that declares a window table. `operations()` is a literal array with no `this`,
 * so a prototype-only instance (no constructor, no credential) is enough to read it. */
const WINDOWED: Record<string, WindowedPluginClass> = {
  cloudwatch: CloudWatchPlugin,
  datadog: DatadogPlugin,
  prometheus: PrometheusPlugin,
  loki: LokiPlugin,
  coralogix: CoralogixPlugin,
  grafana: GrafanaPlugin,
  'cortex-xdr': CortexXdrPlugin,
  fake: FakeSourcePlugin,
  // epic #275
  'azure-monitor': AzureMonitorPlugin,
  'gcp-monitoring': GcpMonitoringPlugin,
};

function advertised(cls: WindowedPluginClass): OperationDescriptor[] {
  return (Object.create(cls.prototype) as { operations(): OperationDescriptor[] }).operations();
}

describe('operation windows (feature 20260904-130050, per-plugin since 20260906-204144-data-source-sdk)', () => {
  it('every plugin with a WINDOWS static registered it under its own source name', () => {
    for (const source of Object.keys(WINDOWED)) {
      expect(registeredWindowSources()).toContain(source);
      for (const [operation, spec] of Object.entries(WINDOWED[source].WINDOWS)) {
        expect(windowDescriptorFor(source, operation)).toBe(spec);
      }
    }
  });

  it('every window entry names an operation its plugin advertises, with the same param names', () => {
    for (const [source, cls] of Object.entries(WINDOWED)) {
      const ops = advertised(cls);
      for (const [operation, spec] of Object.entries(cls.WINDOWS)) {
        const d = ops.find((o) => o.operation === operation);
        expect(d).toBeDefined();
        const names = Object.keys(d!.params);
        expect(names).toEqual(expect.arrayContaining([spec.start, spec.end]));
        if (spec.step) expect(names).toContain(spec.step);
        // The descriptor carries the same spec object the static table holds (`source`: the
        // one string the assertion message needs when this fails).
        expect({ source, window: d!.window }).toEqual({ source, window: spec });
      }
    }
  });

  it('every descriptor whose params include the plugin declared start/end names carries a window', () => {
    for (const [source, cls] of Object.entries(WINDOWED)) {
      const pairs = new Set(Object.values(cls.WINDOWS).map((w) => `${w.start}|${w.end}`));
      for (const d of advertised(cls)) {
        const names = Object.keys(d.params);
        const windowed = [...pairs].some((pair) => {
          const [start, end] = pair.split('|');
          return names.includes(start) && names.includes(end);
        });
        if (windowed) {
          expect({ source, operation: d.operation, window: d.window }).toEqual({ source, operation: d.operation, window: cls.WINDOWS[d.operation] });
        } else {
          expect(d.window).toBeUndefined();
        }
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
    expect(applyWindow(windowDescriptorFor('cortex-xdr', 'listIncidents'), {}, { fromMs: FROM, toMs: TO })).toMatchObject({ from: '2026-09-04T14:00:00.000Z', to: '2026-09-04T15:00:00.000Z' });
    expect(applyWindow(windowDescriptorFor('fake', 'rangeQuery'), {}, { fromMs: FROM, toMs: TO })).toMatchObject({ start: '2026-09-04T14:00:00.000Z', end: '2026-09-04T15:00:00.000Z', step: 10 });
  });

  it('leaves params untouched for operations without a window', () => {
    const p = { TargetGroupArn: 'x' };
    expect(applyWindow(windowDescriptorFor('cloudwatch', 'describeTargetHealth'), p, { fromMs: FROM, toMs: TO })).toBe(p);
    expect(windowDescriptorFor('no-such-source', 'anything')).toBeUndefined();
  });

  it('respects a requested step and the CloudWatch 60s floor', () => {
    expect(stepSecondsFor({ fromMs: FROM, toMs: TO }, 60)).toBe(60);
    expect(applyWindow(windowDescriptorFor('prometheus', 'rangeQuery'), { step: '5m' }, { fromMs: FROM, toMs: TO }).step).toBe('5m');
  });
});
