// default-factories.ts — the source factories this lib ships, in one list
// (pluggable-core US4, R16). `createPluginRegistry` iterates this; core-api's
// `TenantSignalsModule` registers the same factories explicitly and a spec there asserts the
// two agree, so a source added in one place cannot be missing from the other.
// (Corrected 627-aws-security-signals: this comment said "ten" while the file already
// shipped twelve; kept a plain, count-free description this time rather than re-drifting
// the moment a thirteenth is added.)
import type { SourcePluginFactory } from '../plugins/factory';
import { CloudWatchSourceFactory } from '../plugins/cloudwatch/factory';
// 627-aws-security-signals: three more AWS-backed sources sharing the 'aws' connection.
import { GuardDutySourceFactory } from '../plugins/guardduty/factory';
import { SecurityHubSourceFactory } from '../plugins/securityhub/factory';
import { WafV2SourceFactory } from '../plugins/wafv2/factory';
import { DatadogSourceFactory } from '../plugins/datadog/factory';
import { CoralogixSourceFactory } from '../plugins/coralogix/factory';
// epic #275: Azure Monitor / Log Analytics and GCP Cloud Monitoring / Cloud Logging.
import { AzureMonitorSourceFactory } from '../plugins/azure-monitor/factory';
import { GcpMonitoringSourceFactory } from '../plugins/gcp-monitoring/factory';
import { GithubSourceFactory } from '../plugins/github/factory';
import { SentrySourceFactory } from '../plugins/sentry/factory';
// 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR, its own dedicated connection.
import { CortexXdrSourceFactory } from '../plugins/cortex-xdr/factory';
import { PrometheusSourceFactory } from '../plugins/prometheus/factory';
import { LokiSourceFactory } from '../plugins/loki/factory';
import { GrafanaSourceFactory } from '../plugins/grafana/factory';
import { BuzzSourceFactory } from '../plugins/buzz/factory';
import { McpSourceFactory } from '../plugins/mcp/factory';
// 20260906-204144-data-source-sdk: the developer-hosted Source Protocol source and the
// dev-only fake source (see each factory's own header for why registration is unconditional).
import { RemoteSourceFactory } from '../plugins/remote/factory';
import { FakeSourceFactory } from '../plugins/fake/factory';
// specs/20260825-vendor-status-watch: registered unconditionally, same as Remote/Fake above —
// harmless when no tenant has a connection (research.md R3).
import { VendorStatusSourceFactory } from '../plugins/vendor-status/factory';
// specs/20261003-020000-k8s-cluster-agent: a cluster running the Landfall cluster agent, read
// through the agent relay and only for incidents the cluster is involved in.
import { KubernetesSourceFactory } from '../plugins/kubernetes/factory';
// specs/20261003-030000-mysql-signals: databases read through the standalone Landfall MySQL
// agent, over the same relay and involvement gate as a cluster.
import { MysqlSourceFactory } from '../plugins/mysql/factory';
import { SourcePluginFactoryRegistry } from './factory-registry';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function defaultSourceFactories(): Array<SourcePluginFactory<any>> {
  return [
    new CloudWatchSourceFactory(),
    // 627-aws-security-signals: grouped with CloudWatch — all four share the 'aws' integration.
    new GuardDutySourceFactory(),
    new SecurityHubSourceFactory(),
    new WafV2SourceFactory(),
    new DatadogSourceFactory(),
    new CoralogixSourceFactory(),
    new AzureMonitorSourceFactory(),
    new GcpMonitoringSourceFactory(),
    new GithubSourceFactory(),
    new SentrySourceFactory(),
    new PrometheusSourceFactory(),
    new LokiSourceFactory(),
    new GrafanaSourceFactory(),
    new BuzzSourceFactory(),
    new McpSourceFactory(),
    new RemoteSourceFactory(),
    new FakeSourceFactory(),
    new VendorStatusSourceFactory(),
    new CortexXdrSourceFactory(),
    new KubernetesSourceFactory(),
    new MysqlSourceFactory(),
  ];
}

/** A fresh registry holding every factory this lib ships. */
export function createDefaultSourceFactoryRegistry(): SourcePluginFactoryRegistry {
  const registry = new SourcePluginFactoryRegistry();
  for (const factory of defaultSourceFactories()) registry.register(factory);
  return registry;
}
