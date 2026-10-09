// loki/factory.ts — the Loki source factory (pluggable-core US4, R16). `buildFrom` is the
// `source === 'loki'` arm moved from core-api's `tenant-credential-resolver.ts`
// (20260821-160438-loki).
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, trimmedString, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { LokiPlugin, type LokiPluginConfig } from './loki.plugin';

export const lokiCredentialSchema = z
  .object({
    baseUrl: z.string({ message: 'loki connection has no baseUrl' }).trim().min(1, 'loki connection has no baseUrl'),
    tenantId: z.string().optional(),
    bearerToken: z.string().optional(),
    basicAuthUsername: z.string().optional(),
    basicAuthPassword: z.string().optional(),
  })
  .passthrough();

export class LokiSourceFactory implements SourcePluginFactory<LokiPluginConfig> {
  readonly sourceId = 'loki';
  readonly integrationId = 'loki';
  readonly proxyKey = 'loki';
  readonly credentialSchema = lokiCredentialSchema;

  create(pluginConfig: LokiPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new LokiPlugin(pluginConfig, deps.fetchImpl) : new LokiPlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(lokiCredentialSchema, config, secrets);
    const tenantId = trimmedString(parsed.tenantId);
    const bearerToken = trimmedString(parsed.bearerToken);
    const basicUser = trimmedString(parsed.basicAuthUsername);
    const basicPass = trimmedString(parsed.basicAuthPassword);
    return this.create(
      {
        baseUrl: parsed.baseUrl,
        ...(tenantId ? { tenantId } : {}),
        ...(bearerToken ? { bearerToken } : {}),
        ...(basicUser && basicPass ? { basicAuth: { username: basicUser, password: basicPass } } : {}),
      },
      deps,
    );
  }
}
