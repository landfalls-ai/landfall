// Barrel for the source-plugin contract (feature 002, US2) and the concrete
// read-only plugins.
export * from './plugin';
export {
  CloudWatchPlugin,
  type AwsPluginConfig,
} from './cloudwatch/cloudwatch.plugin';
export {
  DatadogPlugin,
  type DatadogPluginConfig,
} from './datadog/datadog.plugin';
export {
  CoralogixPlugin,
  type CoralogixPluginConfig,
} from './coralogix/coralogix.plugin';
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
