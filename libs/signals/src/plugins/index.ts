// Barrel for the source-plugin contract (feature 002, US2) and the concrete
// read-only plugins. 20260906-204144-data-source-sdk: importing a plugin module here is
// also what registers its `WINDOWS` table with `model/window.ts`, so every plugin must be
// listed here, even one nothing else in this barrel references.
export * from './plugin';
export * from './kinds';
export {
  CloudWatchPlugin,
  type AwsPluginConfig,
} from './cloudwatch/cloudwatch.plugin';
// 627-aws-security-signals: GuardDuty/Security Hub/WAFv2 — three new AWS-backed sources
// sharing the same 'aws' stored connection as CloudWatch (research.md R2/R4).
export { GuardDutyPlugin } from './guardduty/guardduty.plugin';
export { SecurityHubPlugin } from './securityhub/securityhub.plugin';
export { WafV2Plugin } from './wafv2/wafv2.plugin';
export {
  DatadogPlugin,
  type DatadogPluginConfig,
} from './datadog/datadog.plugin';
export {
  CoralogixPlugin,
  type CoralogixPluginConfig,
} from './coralogix/coralogix.plugin';
// epic #275: Azure Monitor / Log Analytics and GCP Cloud Monitoring / Cloud Logging.
export {
  AzureMonitorPlugin,
  type AzureMonitorPluginConfig,
} from './azure-monitor/azure-monitor.plugin';
export {
  GcpMonitoringPlugin,
  type GcpMonitoringPluginConfig,
} from './gcp-monitoring/gcp-monitoring.plugin';
// Feature 20260818: GitHub — the first source-control plugin (US2/US3).
export {
  GithubPlugin,
  type GithubPluginConfig,
} from './github/github.plugin';
// Feature 20260819-121117: Sentry — error-telemetry read plugin.
export {
  SentryPlugin,
  type SentryPluginConfig,
} from './sentry/sentry.plugin';
// 20260824-otel-collector: Prometheus — the queryable store this feature's own Collector feeds.
export {
  PrometheusPlugin,
  type PrometheusPluginConfig,
} from './prometheus/prometheus.plugin';
// 20260821-160438-loki: Loki — self-hosted log aggregation, shipped by Promtail.
export {
  LokiPlugin,
  type LokiPluginConfig,
} from './loki/loki.plugin';
// 20260822-124217-grafana: Grafana — datasource-proxy reach to anything the org's own Grafana has
// configured, plus its own contact point for incident-triggering (US3 needs no plugin code).
export {
  GrafanaPlugin,
  type GrafanaPluginConfig,
} from './grafana/grafana.plugin';
// 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR — a security-telemetry
// source with its own dedicated connection (unlike GuardDuty's shared 'aws' key).
export {
  CortexXdrPlugin,
  type CortexXdrPluginConfig,
} from './cortex-xdr/cortex-xdr.plugin';
// 20260905-104436-buzz-acp-integration: Buzz — the first CHAT source in the catalog; reads the
// connected channel and its threads through the bot's signed relay reads (FR-024).
export {
  BuzzPlugin,
  BUZZ_MESSAGE_KINDS,
  type BuzzPluginConfig,
  type BuzzRelayReader,
} from './buzz/buzz.plugin';
// 20260906-204144-data-source-sdk: the deterministic fake source (research R9). Reaches a
// tenant only through the dev-gated `FakeSourceIntegrationAdapter`; exported so the
// conformance suite and the local harness have one source that needs no credential at all.
export {
  FakeSourcePlugin,
  type FakePluginConfig,
} from './fake/fake.plugin';
// 20260906-204144-data-source-sdk (research R6): the generic `remote` source, one plugin for any
// service implementing the Landfall Source Protocol over HTTP or gRPC.
export {
  RemoteSourcePlugin,
  probeRemoteSource,
  createSourceClient,
  remoteTenantRef,
  type RemotePluginConfig,
  type RemoteTransport,
  type RemoteRawResult,
  type RemoteSourceProbeResult,
} from './remote/remote.plugin';
export {
  REMOTE_SOURCE_TIMEOUT_MS,
  REMOTE_SOURCE_MAX_RESPONSE_BYTES,
  SourceClientError,
  type SourceClient,
  type SourceClientOptions,
  type SourceClientErrorKind,
} from './remote/client';
export { HttpSourceClient } from './remote/http-client';
export { GrpcSourceClient, parseGrpcEndpoint } from './remote/grpc-client';
// pluggable-core US4 (research R16): the source-factory port and one factory per plugin.
export * from './factory';
export { CloudWatchSourceFactory, cloudwatchCredentialSchema } from './cloudwatch/factory';
// 627-aws-security-signals
export { GuardDutySourceFactory, guarddutyCredentialSchema } from './guardduty/factory';
export { SecurityHubSourceFactory, securityhubCredentialSchema } from './securityhub/factory';
export { WafV2SourceFactory, wafv2CredentialSchema } from './wafv2/factory';
export { DatadogSourceFactory, datadogCredentialSchema, datadogApiBase } from './datadog/factory';
export { CoralogixSourceFactory, coralogixCredentialSchema, coralogixApiBase } from './coralogix/factory';
export { AzureMonitorSourceFactory, azureMonitorCredentialSchema } from './azure-monitor/factory';
export { GcpMonitoringSourceFactory, gcpMonitoringCredentialSchema } from './gcp-monitoring/factory';
export { GithubSourceFactory, githubCredentialSchema } from './github/factory';
export { SentrySourceFactory, sentryCredentialSchema, sentryApiBase } from './sentry/factory';
export { CortexXdrSourceFactory, cortexXdrCredentialSchema } from './cortex-xdr/factory';
export { PrometheusSourceFactory, prometheusCredentialSchema } from './prometheus/factory';
export { LokiSourceFactory, lokiCredentialSchema } from './loki/factory';
export { GrafanaSourceFactory, grafanaCredentialSchema } from './grafana/factory';
export { BuzzSourceFactory, buzzCredentialSchema, BUZZ_CONTEXT_HINT } from './buzz/factory';
// pluggable-core US4: the generic MCP source — any MCP server's read-only tools.
export {
  McpSourcePlugin,
  MCP_SOURCE,
  MCP_CLIENT_INFO,
  partitionTools,
  paramsFromInputSchema,
  type McpPluginConfig,
  type McpDiscovery,
} from './mcp/mcp-source-plugin';
export { McpSourceFactory, mcpCredentialSchema } from './mcp/factory';
// 20260906-204144-data-source-sdk: factories for the remote and fake sources above.
export { RemoteSourceFactory, remoteCredentialSchema } from './remote/factory';
export { FakeSourceFactory, fakeCredentialSchema } from './fake/factory';
// specs/20260825-vendor-status-watch: the vendor-status watch source (research.md R3) — the
// first plugin reading Postgres directly rather than a vendor API (S1's `VendorStatusStorePort`).
export {
  VendorStatusSourcePlugin,
  type VendorStatusPluginConfig,
} from './vendor-status/vendor-status.plugin';
export { VendorStatusSourceFactory, vendorStatusCredentialSchema } from './vendor-status/factory';
export type {
  VendorStatusStorePort,
  VendorStatusWatchedProviderRow,
  VendorAdvisoryRow,
} from './vendor-status/store-port';
// specs/20261003-020000-k8s-cluster-agent: the `kubernetes` source over the agent relay port.
export { KubernetesSourcePlugin, AGENT_ERROR_CODES, agentErrorText, type KubernetesPluginConfig } from './kubernetes/kubernetes.plugin';
export { KubernetesSourceFactory, kubernetesCredentialSchema } from './kubernetes/factory';
export {
  KUBERNETES_SOURCE,
  KUBERNETES_OPERATIONS,
  KUBERNETES_OPERATION_IDS,
  KUBERNETES_READ_TIMEOUT_MS,
  advertisedOperations,
} from './kubernetes/operations';
export { kubernetesToEntries, kubernetesToSeries } from './kubernetes/shapes';
export type {
  AgentRelay,
  AgentRelayRequest,
  AgentRelayOutcome,
  AgentRelayRefusal,
  AgentResultWire,
  AgentErrorWire,
  AgentDescription,
  AgentTargetWire,
} from './kubernetes/relay';
// specs/20261003-030000-mysql-signals: the `mysql` source, read through the standalone Landfall MySQL agent.
export { MysqlSourcePlugin, type MysqlPluginConfig } from './mysql/mysql.plugin';
export { MysqlSourceFactory, mysqlCredentialSchema } from './mysql/factory';
export {
  MYSQL_SOURCE,
  MYSQL_MODULE,
  MYSQL_OPERATIONS,
  MYSQL_OPERATION_IDS,
  MYSQL_READ_TIMEOUT_MS,
  advertisedMysqlOperations,
} from './mysql/operations';
export { mysqlToSeries } from './mysql/shapes';
// 20260906-204144-data-source-sdk: the credential-free shape registry the dashboard
// engine's WidgetExecutor wires in (see the file header for why it is separate from
// `shape-adapters.ts`'s per-tenant, credentialed lookup).
export { STATIC_SHAPE_BY_SOURCE, shapeRawBySource, type StaticShapeAdapters } from './shape-registry';
