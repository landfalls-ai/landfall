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
// Both sources are OPTIONAL (FR-033). An organization that has configured only
// Datadog gets a registry with only the Datadog plugin, and `cloudwatch` is
// therefore not offered to it as a capability at all — not offered, rather than
// offered and failing. An agent told CloudWatch exists WILL try to use it, burn a
// turn on a failing call and then reason about the failure, producing a finding
// shaped by an error that really means "this customer never connected AWS".

import { PluginRegistry } from '../registry/registry';
import {
  CloudWatchPlugin,
  type AwsPluginConfig,
} from '../plugins/cloudwatch/cloudwatch.plugin';
import {
  DatadogPlugin,
  type DatadogPluginConfig,
} from '../plugins/datadog/datadog.plugin';
import {
  CoralogixPlugin,
  type CoralogixPluginConfig,
} from '../plugins/coralogix/coralogix.plugin';
import {
  GithubPlugin,
  type GithubPluginConfig,
} from '../plugins/github/github.plugin';
import {
  SentryPlugin,
  type SentryPluginConfig,
} from '../plugins/sentry/sentry.plugin';
// 20260824-otel-collector: Prometheus — the queryable store this feature's own Collector feeds.
import {
  PrometheusPlugin,
  type PrometheusPluginConfig,
} from '../plugins/prometheus/prometheus.plugin';
// 20260821-160438-loki: Loki — self-hosted log aggregation, shipped by Promtail.
import {
  LokiPlugin,
  type LokiPluginConfig,
} from '../plugins/loki/loki.plugin';
// 20260822-124217-grafana: Grafana — datasource-proxy reach to anything the org's own Grafana has
// configured.
import {
  GrafanaPlugin,
  type GrafanaPluginConfig,
} from '../plugins/grafana/grafana.plugin';
// 20260905-104436-buzz-acp-integration: Buzz — channel messages and threads, signed reads only.
import {
  BuzzPlugin,
  type BuzzPluginConfig,
} from '../plugins/buzz/buzz.plugin';
// 20260906-204144-data-source-sdk: the deterministic fake source (research R9), dev-gated at
// the adapter, so a registry only ever carries it for a tenant that connected it.
import {
  FakeSourcePlugin,
  type FakePluginConfig,
} from '../plugins/fake/fake.plugin';
// 20260906-204144-data-source-sdk: the generic remote source (research R6); the config carries
// the connection's credential and the capabilities captured at verify time.
import {
  RemoteSourcePlugin,
  type RemotePluginConfig,
} from '../plugins/remote/remote.plugin';

/**
 * Source credentials the proxy resolves from config (never exposed to callers).
 * Each source is optional: absent means the organization has not configured it,
 * and the resulting registry simply does not serve that source.
 */
export interface SignalsProxyConfig {
  aws?: AwsPluginConfig;
  datadog?: DatadogPluginConfig;
  coralogix?: CoralogixPluginConfig;
  // Feature 20260818: GitHub — `getInstallationToken` closes over the
  // platform-level `GithubAppAuth` + the connection's `installationId`
  // (@landfall/integrations); this plugin never receives credential
  // material directly, only the ability to mint a token on demand.
  github?: GithubPluginConfig;
  // Feature 20260819-121117: Sentry — error-telemetry read plugin.
  sentry?: SentryPluginConfig;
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
  // 20260906-204144-data-source-sdk: the fake source; holds a seed, never a credential.
  fake?: FakePluginConfig;
  // 20260906-204144-data-source-sdk: a hosted service speaking the Landfall Source Protocol.
  remote?: RemotePluginConfig;
}

/**
 * Build a {@link PluginRegistry} with the configured source plugins connected.
 * The plugins (not the caller) own the resulting credentialed clients — this
 * factory is the only place the raw credentials are read (FR-003).
 */
export function createPluginRegistry(config: SignalsProxyConfig): PluginRegistry {
  const registry = new PluginRegistry();
  if (config.aws) registry.register(new CloudWatchPlugin(config.aws));
  if (config.datadog) registry.register(new DatadogPlugin(config.datadog));
  if (config.coralogix) registry.register(new CoralogixPlugin(config.coralogix));
  if (config.github) registry.register(new GithubPlugin(config.github));
  if (config.sentry) registry.register(new SentryPlugin(config.sentry));
  if (config.prometheus) registry.register(new PrometheusPlugin(config.prometheus));
  if (config.loki) registry.register(new LokiPlugin(config.loki));
  if (config.grafana) registry.register(new GrafanaPlugin(config.grafana));
  if (config.buzz) registry.register(new BuzzPlugin(config.buzz));
  if (config.fake) registry.register(new FakeSourcePlugin(config.fake));
  if (config.remote) registry.register(new RemoteSourcePlugin(config.remote));
  return registry;
}
