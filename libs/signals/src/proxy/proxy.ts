// Credential-proxy (feature 002, US2 — RAW-data plugins).
//
// The credential-proxy is the seam between callers (and, later, feature 003's
// sandboxed dashboard code) and the telemetry sources. It resolves source
// credentials from config, builds the source plugins — which OWN the credentialed
// SDK clients internally — and hands back a read-only {@link PluginRegistry}. The
// credentials are held inside the plugins' private fields and are NEVER returned
// to a caller (FR-008): the registry exposes only `list`/`get`/`invoke`, all
// read-only. Callers pass an operation + params and get a `RawResult` envelope.

import { PluginRegistry } from '../registry/registry';
import {
  CloudWatchPlugin,
  type AwsPluginConfig,
} from '../plugins/cloudwatch/cloudwatch.plugin';
import {
  DatadogPlugin,
  type DatadogPluginConfig,
} from '../plugins/datadog/datadog.plugin';

/**
 * Source credentials the proxy resolves from config (never exposed to callers).
 * Populated from `@landfall/config` at composition time.
 */
export interface SignalsProxyConfig {
  aws: AwsPluginConfig;
  datadog: DatadogPluginConfig;
}

/**
 * Build a {@link PluginRegistry} with both source plugins connected from config.
 * The plugins (not the caller) own the resulting credentialed clients — this
 * factory is the only place the raw credentials are read.
 */
export function createPluginRegistry(config: SignalsProxyConfig): PluginRegistry {
  const registry = new PluginRegistry();
  registry.register(new CloudWatchPlugin(config.aws));
  registry.register(new DatadogPlugin(config.datadog));
  return registry;
}
