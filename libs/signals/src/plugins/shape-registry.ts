// shape-registry.ts — a source-keyed lookup of shape adapters that need no credential
// (20260906-204144-data-source-sdk, research R2/R3, rebased onto pluggable-core's
// WidgetExecutor port).
//
// Every bundled plugin's `toSeries`/`toEntries` is a STATIC, stateless function of the
// raw payload alone (`CloudWatchPlugin.toSeries`, `DatadogPlugin.toSeries`, …) — shaping
// a CloudWatch response does not depend on which AWS account produced it. That is what
// makes this registry possible: the dashboard engine's `WidgetExecutor` port builds its
// render host ONCE per process, with a synchronous `shape(raw)` dependency that carries
// no tenant context (`RawData` is `{source, operation, params, raw, ...}`, never a
// credential or a `ctx`). A per-tenant, credential-resolving lookup
// (`apps/core-api/src/signals/shape-adapters.ts`, used by the discovery/query agent
// ports and by the watcher/live-metrics pollers, which ARE async-friendly) cannot be
// threaded through that synchronous, DI-time-constructed callback.
//
// `remote` is deliberately absent: its shaping reads the specific response's own
// optional `series`/`entries` field alongside the paired `raw` payload (a stateful,
// per-connection instance method, `RemoteSourcePlugin#toSeries`), not a pure function of
// `raw` alone — it cannot be made static without losing that pairing. A remote-sourced
// widget therefore renders from raw in the dashboard host today; its catalog reads
// (`libs/diagnosis-agent`) and its own conformance suite already exercise the real
// shape adapter through the credentialed instance.
//
// `guardduty`/`securityhub`/`wafv2` (627-aws-security-signals) are ALSO deliberately
// absent, for a simpler reason: every operation on all three is `kind: 'changes'` —
// discrete finding/record lists, not a metrics series or a log stream — so neither
// `toSeries` nor `toEntries` applies. This is not an oversight; there is nothing for
// these three sources to adapt.
import type { LogEntry, RawSeries } from '../model/shapes';
import { CloudWatchPlugin } from './cloudwatch/cloudwatch.plugin';
import { DatadogPlugin } from './datadog/datadog.plugin';
import { PrometheusPlugin } from './prometheus/prometheus.plugin';
import { LokiPlugin } from './loki/loki.plugin';
import { CoralogixPlugin } from './coralogix/coralogix.plugin';
import { FakeSourcePlugin } from './fake/fake.plugin';
// epic #275 (research.md R9 item 7): both new plugins' toSeries/toEntries are pure static
// functions of raw alone — exactly the shape this credential-free registry requires.
import { AzureMonitorPlugin } from './azure-monitor/azure-monitor.plugin';
import { GcpMonitoringPlugin } from './gcp-monitoring/gcp-monitoring.plugin';
// specs/20261003-020000-k8s-cluster-agent: pure functions of the agent's raw payload.
import { KubernetesSourcePlugin } from './kubernetes/kubernetes.plugin';
import { MysqlSourcePlugin } from './mysql/mysql.plugin';

export interface StaticShapeAdapters {
  toSeries?: (raw: unknown) => RawSeries[] | undefined;
  toEntries?: (raw: unknown) => LogEntry[] | undefined;
}

/** Every bundled source whose shaping needs no credential. */
export const STATIC_SHAPE_BY_SOURCE: Readonly<Record<string, StaticShapeAdapters>> = {
  cloudwatch: { toSeries: CloudWatchPlugin.toSeries, toEntries: CloudWatchPlugin.toEntries },
  datadog: { toSeries: DatadogPlugin.toSeries, toEntries: DatadogPlugin.toEntries },
  prometheus: { toSeries: PrometheusPlugin.toSeries },
  loki: { toEntries: LokiPlugin.toEntries },
  coralogix: { toEntries: CoralogixPlugin.toEntries },
  fake: { toSeries: FakeSourcePlugin.toSeries, toEntries: FakeSourcePlugin.toEntries },
  'azure-monitor': { toSeries: AzureMonitorPlugin.toSeries, toEntries: AzureMonitorPlugin.toEntries },
  'gcp-monitoring': { toSeries: GcpMonitoringPlugin.toSeries, toEntries: GcpMonitoringPlugin.toEntries },
  kubernetes: { toSeries: KubernetesSourcePlugin.toSeries, toEntries: KubernetesSourcePlugin.toEntries },
  // specs/20261003-030000-mysql-signals: server metrics and error spikes as series.
  mysql: { toSeries: MysqlSourcePlugin.toSeries },
};

/** `{series}` or `{entries}` for a source this registry knows, best effort; `undefined`
 * (never a throw) for an unknown source, an adapter that answers nothing, or one that
 * throws — the dashboard host's own contract is to fall back to raw in every such case. */
export function shapeRawBySource(source: string, raw: unknown): { series?: RawSeries[]; entries?: LogEntry[] } | undefined {
  const adapters = STATIC_SHAPE_BY_SOURCE[source];
  if (!adapters) return undefined;
  try {
    const series = adapters.toSeries?.(raw);
    if (series?.length) return { series };
    const entries = adapters.toEntries?.(raw);
    if (entries?.length) return { entries };
  } catch {
    return undefined;
  }
  return undefined;
}
