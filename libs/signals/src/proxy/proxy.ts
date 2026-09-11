// Credential-proxy (feature 002, US2 — RAW-data plugins).
//
// The credential-proxy is the seam between callers (and, later, feature 003's
// sandboxed dashboard code) and the telemetry sources. It resolves source
// credentials from config, builds the source plugins — which OWN the credentialed
// SDK clients internally — and hands back a read-only {@link PluginRegistry}. The
// credentials are held inside the plugins' private fields and are NEVER returned
// to a caller (FR-008): the registry exposes only `list`/`get`/`invoke`, all
// read-only. Callers pass an operation + params and get a `RawResult` envelope.
//
// Feature 046 changes WHO calls this and HOW OFTEN, not what it does. It used to
// be invoked from three module-scope singletons built from process-wide env
// config, which is why every organization read the same AWS account. It is now
// invoked once per (organization, connection) by core-api's
// `TenantCredentialResolver`, from credentials stored per organization. The
// comment below — "this factory is the only place the raw credentials are read"
// — was true before and is required by FR-003 to stay true; it is now true of a
// per-tenant credential rather than a global one.
//
// Every source is OPTIONAL (FR-033). An organization that has configured only
// Datadog gets a registry with only the Datadog plugin, and `cloudwatch` is
// therefore not offered to it as a capability at all — not offered, rather than
// offered and failing. An agent told CloudWatch exists WILL try to use it, burn a
// turn on a failing call and then reason about the failure, producing a finding
// shaped by an error that really means "this customer never connected AWS".
//
// pluggable-core US4 (research R16, review F22): the per-source `if (config.x)
// registry.register(new XPlugin(config.x))` ladder that used to live here is gone.
// `createPluginRegistry` iterates the source-factory registry instead: each factory
// names the `SignalsProxyConfig` key it reads (`proxyKey`) and constructs its plugin
// (`create`). Adding a source is one factory file, registered once.

import { PluginRegistry } from '../registry/registry';
import type { SourcePluginFactoryRegistry } from '../registry/factory-registry';
import { createDefaultSourceFactoryRegistry } from '../registry/default-factories';
import type { FactoryDeps } from '../plugins/factory';
import type { AwsPluginConfig } from '../plugins/cloudwatch/cloudwatch.plugin';
import type { DatadogPluginConfig } from '../plugins/datadog/datadog.plugin';
import type { CoralogixPluginConfig } from '../plugins/coralogix/coralogix.plugin';
import type { AzureMonitorPluginConfig } from '../plugins/azure-monitor/azure-monitor.plugin';
import type { GcpMonitoringPluginConfig } from '../plugins/gcp-monitoring/gcp-monitoring.plugin';
import type { GithubPluginConfig } from '../plugins/github/github.plugin';
import type { SentryPluginConfig } from '../plugins/sentry/sentry.plugin';
// 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR — its own dedicated
// connection, not shared under `aws` the way GuardDuty/Security Hub/WAFv2 are.
import type { CortexXdrPluginConfig } from '../plugins/cortex-xdr/cortex-xdr.plugin';
import type { PrometheusPluginConfig } from '../plugins/prometheus/prometheus.plugin';
import type { LokiPluginConfig } from '../plugins/loki/loki.plugin';
import type { GrafanaPluginConfig } from '../plugins/grafana/grafana.plugin';
import type { BuzzPluginConfig } from '../plugins/buzz/buzz.plugin';
import type { McpPluginConfig } from '../plugins/mcp/mcp-source-plugin';
// 20260906-204144-data-source-sdk: the fake source and the generic remote source.
import type { FakePluginConfig } from '../plugins/fake/fake.plugin';
import type { RemotePluginConfig } from '../plugins/remote/remote.plugin';

/**
 * Source credentials the proxy resolves from config (never exposed to callers).
 * Each source is optional: absent means the organization has not configured it,
 * and the resulting registry simply does not serve that source. Keys are the
 * factories' `proxyKey`s.
 */
export interface SignalsProxyConfig {
  aws?: AwsPluginConfig;
  datadog?: DatadogPluginConfig;
  coralogix?: CoralogixPluginConfig;
  // epic #275: Azure Monitor / Log Analytics and GCP Cloud Monitoring / Cloud Logging.
  azure?: AzureMonitorPluginConfig;
  gcp?: GcpMonitoringPluginConfig;
  // Feature 20260818: GitHub — `getInstallationToken` closes over the
  // platform-level `GithubAppAuth` + the connection's `installationId`
  // (@landfall/integrations); this plugin never receives credential
  // material directly, only the ability to mint a token on demand.
  github?: GithubPluginConfig;
  // Feature 20260819-121117: Sentry — error-telemetry read plugin.
  sentry?: SentryPluginConfig;
  // 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR — its own key, not
  // shared under `aws`, since Cortex XDR has its own dedicated per-organization connection.
  'cortex-xdr'?: CortexXdrPluginConfig;
  // 20260824-otel-collector: Prometheus — the queryable store this feature's own Collector feeds.
  prometheus?: PrometheusPluginConfig;
  // 20260821-160438-loki: Loki — self-hosted log aggregation, shipped by Promtail.
  loki?: LokiPluginConfig;
  // 20260822-124217-grafana: Grafana — datasource-proxy reach to anything the org's own Grafana
  // has configured (Prometheus, Loki, Tempo, or a provider Landfall has no native plugin for).
  grafana?: GrafanaPluginConfig;
  // 20260905-104436-buzz-acp-integration: Buzz — the connected channel plus a relay reader that
  // owns the bot's key; the plugin itself never sees credential material.
  buzz?: BuzzPluginConfig;
  // pluggable-core US4: any MCP server over Streamable HTTP, offering its read-only tools.
  // The plugin advertises nothing until its `refresh()` has run (`McpSourcePlugin`).
  mcp?: McpPluginConfig;
  // 20260906-204144-data-source-sdk: the fake source; holds a seed, never a credential.
  fake?: FakePluginConfig;
  // 20260906-204144-data-source-sdk: a hosted service speaking the Landfall Source Protocol.
  remote?: RemotePluginConfig;
}

/** The default factory registry, built once per process for the config-keyed path. */
let defaultFactories: SourcePluginFactoryRegistry | undefined;

/**
 * Build a {@link PluginRegistry} with the configured source plugins connected.
 * The plugins (not the caller) own the resulting credentialed clients — this
 * factory is the only place the raw credentials are read (FR-003).
 */
export function createPluginRegistry(
  config: SignalsProxyConfig,
  factories: SourcePluginFactoryRegistry = (defaultFactories ??= createDefaultSourceFactoryRegistry()),
  deps: FactoryDeps = {},
): PluginRegistry {
  const registry = new PluginRegistry();
  const byKey = config as Record<string, unknown>;
  for (const factory of factories.list()) {
    const pluginConfig = byKey[factory.proxyKey];
    if (pluginConfig) registry.register(factory.create(pluginConfig, deps));
  }
  return registry;
}
