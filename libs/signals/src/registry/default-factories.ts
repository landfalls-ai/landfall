// default-factories.ts — the ten source factories this lib ships, in one list
// (pluggable-core US4, R16). `createPluginRegistry` iterates this; core-api's
// `TenantSignalsModule` registers the same ten explicitly and a spec there asserts the
// two agree, so a source added in one place cannot be missing from the other.
import type { SourcePluginFactory } from '../plugins/factory';
import { CloudWatchSourceFactory } from '../plugins/cloudwatch/factory';
import { DatadogSourceFactory } from '../plugins/datadog/factory';
import { CoralogixSourceFactory } from '../plugins/coralogix/factory';
import { GithubSourceFactory } from '../plugins/github/factory';
import { SentrySourceFactory } from '../plugins/sentry/factory';
import { PrometheusSourceFactory } from '../plugins/prometheus/factory';
import { LokiSourceFactory } from '../plugins/loki/factory';
import { GrafanaSourceFactory } from '../plugins/grafana/factory';
import { BuzzSourceFactory } from '../plugins/buzz/factory';
import { McpSourceFactory } from '../plugins/mcp/factory';
// 20260906-204144-data-source-sdk: the developer-hosted Source Protocol source and the
// dev-only fake source (see each factory's own header for why registration is unconditional).
import { RemoteSourceFactory } from '../plugins/remote/factory';
import { FakeSourceFactory } from '../plugins/fake/factory';
import { SourcePluginFactoryRegistry } from './factory-registry';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function defaultSourceFactories(): Array<SourcePluginFactory<any>> {
  return [
    new CloudWatchSourceFactory(),
    new DatadogSourceFactory(),
    new CoralogixSourceFactory(),
    new GithubSourceFactory(),
    new SentrySourceFactory(),
    new PrometheusSourceFactory(),
    new LokiSourceFactory(),
    new GrafanaSourceFactory(),
    new BuzzSourceFactory(),
    new McpSourceFactory(),
    new RemoteSourceFactory(),
    new FakeSourceFactory(),
  ];
}

/** A fresh registry holding every factory this lib ships. */
export function createDefaultSourceFactoryRegistry(): SourcePluginFactoryRegistry {
  const registry = new SourcePluginFactoryRegistry();
  for (const factory of defaultSourceFactories()) registry.register(factory);
  return registry;
}
