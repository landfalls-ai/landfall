// kinds.spec.ts, 20260906-204144-data-source-sdk (T013): every descriptor of every bundled
// plugin carries a valid `kind` (research R1), and `ConnectedPlugin.kinds` is derived from
// the descriptors by `PluginRegistry.list()` rather than declared beside them.
import {
  PluginRegistry,
  SOURCE_KINDS,
  isLogsSource,
  isMetricsSource,
  kindsOf,
  type OperationDescriptor,
  type SourcePlugin,
} from '../src';
import { BuzzPlugin } from '../src/plugins/buzz/buzz.plugin';
import { CloudWatchPlugin } from '../src/plugins/cloudwatch/cloudwatch.plugin';
import { CoralogixPlugin } from '../src/plugins/coralogix/coralogix.plugin';
import { DatadogPlugin } from '../src/plugins/datadog/datadog.plugin';
import { FakeSourcePlugin } from '../src/plugins/fake/fake.plugin';
import { GithubPlugin } from '../src/plugins/github/github.plugin';
import { GrafanaPlugin } from '../src/plugins/grafana/grafana.plugin';
// 627-aws-security-signals (S4): three new plugins, all kind 'changes'.
import { GuardDutyPlugin } from '../src/plugins/guardduty/guardduty.plugin';
import { SecurityHubPlugin } from '../src/plugins/securityhub/securityhub.plugin';
import { WafV2Plugin } from '../src/plugins/wafv2/wafv2.plugin';
import { LokiPlugin } from '../src/plugins/loki/loki.plugin';
import { PrometheusPlugin } from '../src/plugins/prometheus/prometheus.plugin';
import { SentryPlugin } from '../src/plugins/sentry/sentry.plugin';
// 641-cortex-xdr-integration (epic #641)
import { CortexXdrPlugin } from '../src/plugins/cortex-xdr/cortex-xdr.plugin';
// epic #275
import { AzureMonitorPlugin } from '../src/plugins/azure-monitor/azure-monitor.plugin';
import { GcpMonitoringPlugin } from '../src/plugins/gcp-monitoring/gcp-monitoring.plugin';

/** `operations()` is a literal array with no `this`, so a prototype-only instance reads it. */
function advertised(cls: { prototype: unknown }): OperationDescriptor[] {
  return (Object.create(cls.prototype as object) as { operations(): OperationDescriptor[] }).operations();
}

const PLUGINS: Record<string, { prototype: unknown }> = {
  cloudwatch: CloudWatchPlugin,
  // 627-aws-security-signals
  guardduty: GuardDutyPlugin,
  securityhub: SecurityHubPlugin,
  wafv2: WafV2Plugin,
  datadog: DatadogPlugin,
  coralogix: CoralogixPlugin,
  github: GithubPlugin,
  sentry: SentryPlugin,
  'cortex-xdr': CortexXdrPlugin,
  prometheus: PrometheusPlugin,
  loki: LokiPlugin,
  grafana: GrafanaPlugin,
  buzz: BuzzPlugin,
  fake: FakeSourcePlugin,
  // epic #275
  'azure-monitor': AzureMonitorPlugin,
  'gcp-monitoring': GcpMonitoringPlugin,
};

/** The kinds data-model.md §1 assigns per plugin; a new plugin must be added here on purpose. */
const EXPECTED_KINDS: Record<string, string[]> = {
  cloudwatch: ['metrics', 'logs', 'changes'],
  // 627-aws-security-signals: discrete finding/record lists, not a series or a log
  // stream — exactly the shape 'changes' already exists for (research.md R3).
  guardduty: ['changes'],
  securityhub: ['changes'],
  wafv2: ['changes'],
  datadog: ['metrics', 'logs'],
  coralogix: ['logs'],
  github: ['changes'],
  sentry: ['logs'],
  // 641-cortex-xdr-integration (S2): discrete, addressable alert/incident records with
  // identity and mutable status — matching the GuardDuty/Security Hub/WAFv2 'changes'
  // rationale above, not Sentry's 'logs' event stream.
  'cortex-xdr': ['changes'],
  prometheus: ['metrics'],
  loki: ['logs'],
  grafana: ['metrics'],
  buzz: ['chat'],
  fake: ['metrics', 'logs'],
  // epic #275
  'azure-monitor': ['metrics', 'logs'],
  'gcp-monitoring': ['metrics', 'logs'],
};

describe('descriptor kinds (20260906-204144-data-source-sdk)', () => {
  it('every descriptor of every bundled plugin has a valid kind', () => {
    for (const [source, cls] of Object.entries(PLUGINS)) {
      const ops = advertised(cls);
      expect(ops.length).toBeGreaterThan(0);
      for (const d of ops) {
        expect({ source, operation: d.operation, valid: SOURCE_KINDS.includes(d.kind) }).toEqual({ source, operation: d.operation, valid: true });
      }
    }
  });

  it('each plugin advertises exactly the kinds the data model assigns it', () => {
    for (const [source, cls] of Object.entries(PLUGINS)) {
      expect({ source, kinds: [...new Set(advertised(cls).map((d) => d.kind))].sort() }).toEqual({ source, kinds: [...EXPECTED_KINDS[source]].sort() });
    }
  });

  it('only a plugin implementing a capability marks canonical operations, and only for that kind', () => {
    for (const cls of Object.values(PLUGINS)) {
      const plugin = Object.create(cls.prototype as object) as SourcePlugin;
      const ops = advertised(cls);
      for (const d of ops) {
        if (d.canonical === undefined) continue;
        expect(['metrics', 'logs']).toContain(d.kind);
      }
    }
    // The fake is the one bundled plugin with capability objects in this phase; its
    // markers line up with the canonical calls its capabilities expose.
    const fake = new FakeSourcePlugin();
    expect(isMetricsSource(fake)).toBe(true);
    expect(isLogsSource(fake)).toBe(true);
    const canonical = fake.operations().filter((d) => d.canonical).map((d) => `${d.kind}.${d.canonical}`);
    expect(canonical.sort()).toEqual(['logs.range', 'logs.streams', 'metrics.list', 'metrics.range']);
  });

  it('ConnectedPlugin.kinds is derived from the descriptors, distinct and in first-seen order', () => {
    const registry = new PluginRegistry();
    registry.register(new FakeSourcePlugin());
    registry.register({
      source: 'mixed',
      operations: () => [
        { operation: 'a', kind: 'changes', description: '', params: {} },
        { operation: 'b', kind: 'metrics', description: '', params: {} },
        { operation: 'c', kind: 'changes', description: '', params: {} },
      ],
      invoke: async () => {
        throw new Error('not invoked');
      },
    });
    const listed = registry.list();
    expect(listed.find((p) => p.source === 'fake')?.kinds).toEqual(['metrics', 'logs']);
    expect(listed.find((p) => p.source === 'mixed')?.kinds).toEqual(['changes', 'metrics']);
    expect(kindsOf([])).toEqual([]);
  });
});
