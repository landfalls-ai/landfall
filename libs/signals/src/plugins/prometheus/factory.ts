// prometheus/factory.ts — the Prometheus source factory (pluggable-core US4, R16).
// `buildFrom` is the `source === 'prometheus'` arm moved from core-api's
// `tenant-credential-resolver.ts` (20260824-otel-collector).
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, trimmedString, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { PrometheusPlugin, type PrometheusPluginConfig } from './prometheus.plugin';

export const prometheusCredentialSchema = z
  .object({
    baseUrl: z.string({ message: 'prometheus connection has no baseUrl' }).trim().min(1, 'prometheus connection has no baseUrl'),
    bearerToken: z.string().optional(),
    basicAuthUsername: z.string().optional(),
    basicAuthPassword: z.string().optional(),
  })
  .passthrough();

export class PrometheusSourceFactory implements SourcePluginFactory<PrometheusPluginConfig> {
  readonly sourceId = 'prometheus';
  readonly integrationId = 'prometheus';
  readonly proxyKey = 'prometheus';
  readonly credentialSchema = prometheusCredentialSchema;

  create(pluginConfig: PrometheusPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new PrometheusPlugin(pluginConfig, deps.fetchImpl) : new PrometheusPlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(prometheusCredentialSchema, config, secrets);
    const bearerToken = trimmedString(parsed.bearerToken);
    const basicUser = trimmedString(parsed.basicAuthUsername);
    const basicPass = trimmedString(parsed.basicAuthPassword);
    return this.create(
      {
        baseUrl: parsed.baseUrl,
        ...(bearerToken ? { bearerToken } : {}),
        ...(basicUser && basicPass ? { basicAuth: { username: basicUser, password: basicPass } } : {}),
      },
      deps,
    );
  }
}
