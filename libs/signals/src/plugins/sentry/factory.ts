// sentry/factory.ts — the Sentry source factory (pluggable-core US4, R16). `buildFrom` is
// the `source === 'sentry'` arm moved from core-api's `tenant-credential-resolver.ts`
// (feature 20260819-121117); `sentryApiBase` moved with it.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, trimmedString, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { SentryPlugin, type SentryPluginConfig } from './sentry.plugin';

/**
 * Mirrors `datadogApiBase`/`coralogixApiBase`'s override-wins shape. Sentry Cloud
 * (`https://sentry.io`) is the default; a self-hosted origin is an explicit override,
 * matching `SentryIntegrationAdapter`'s own `verify()` derivation. Trailing slash
 * stripped so a self-hosted `https://sentry.acme.com/` cannot produce `//api/0/...`.
 */
export function sentryApiBase(config: Record<string, unknown>): string {
  return (trimmedString(config.apiBase) || 'https://sentry.io').replace(/\/+$/, '');
}

// Key order matters: zod reports issues in schema order, and the first issue is the
// refusal reason — authToken before orgSlug, as the resolver arm checked them.
export const sentryCredentialSchema = z
  .object({
    authToken: z.string({ message: 'sentry connection has no authToken' }).trim().min(1, 'sentry connection has no authToken'),
    orgSlug: z.string({ message: 'sentry connection has no orgSlug' }).trim().min(1, 'sentry connection has no orgSlug'),
    projectSlug: z.string().optional(),
    apiBase: z.string().optional(),
  })
  .passthrough();

export class SentrySourceFactory implements SourcePluginFactory<SentryPluginConfig> {
  readonly sourceId = 'sentry';
  readonly integrationId = 'sentry';
  readonly proxyKey = 'sentry';
  readonly credentialSchema = sentryCredentialSchema;

  create(pluginConfig: SentryPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new SentryPlugin(pluginConfig, deps.fetchImpl) : new SentryPlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(sentryCredentialSchema, config, secrets);
    const projectSlug = trimmedString(parsed.projectSlug);
    return this.create(
      {
        apiBase: sentryApiBase(parsed),
        authToken: parsed.authToken,
        orgSlug: parsed.orgSlug,
        ...(projectSlug ? { defaultProjectSlug: projectSlug } : {}),
      },
      deps,
    );
  }
}
