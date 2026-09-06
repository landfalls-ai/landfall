// grafana/factory.ts — the Grafana source factory (pluggable-core US4, R16). `buildFrom`
// is the `source === 'grafana'` arm moved from core-api's `tenant-credential-resolver.ts`
// (20260822-124217-grafana).
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { GrafanaPlugin, type GrafanaPluginConfig } from './grafana.plugin';

export const grafanaCredentialSchema = z
  .object({
    baseUrl: z.string({ message: 'grafana connection has no baseUrl' }).trim().min(1, 'grafana connection has no baseUrl'),
    serviceAccountToken: z
      .string({ message: 'grafana connection has no serviceAccountToken' })
      .trim()
      .min(1, 'grafana connection has no serviceAccountToken'),
  })
  .passthrough();

export class GrafanaSourceFactory implements SourcePluginFactory<GrafanaPluginConfig> {
  readonly sourceId = 'grafana';
  readonly integrationId = 'grafana';
  readonly proxyKey = 'grafana';
  readonly credentialSchema = grafanaCredentialSchema;

  create(pluginConfig: GrafanaPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new GrafanaPlugin(pluginConfig, deps.fetchImpl) : new GrafanaPlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(grafanaCredentialSchema, config, secrets);
    return this.create({ baseUrl: parsed.baseUrl, serviceAccountToken: parsed.serviceAccountToken }, deps);
  }
}
