// coralogix/factory.ts — the Coralogix source factory (pluggable-core US4, R16).
// `buildFrom` is the `source === 'coralogix'` arm moved from core-api's
// `tenant-credential-resolver.ts`; `coralogixApiBase` (story #277) moved with it.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, trimmedString, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { CoralogixPlugin, type CoralogixPluginConfig } from './coralogix.plugin';

/**
 * Story #277: mirrors `datadogApiBase` exactly. The stored `domain` (collected by
 * `CoralogixIntegrationAdapter`'s configSchema) is the SAME value the adapter's own
 * `verify()` derives its host from — this helper and that derivation agree by
 * construction. 079: the explicit `apiBase` override is how a test harness points the
 * tenant-resolved path at a mock Coralogix; a real connection stores only `domain`.
 */
export function coralogixApiBase(config: Record<string, unknown>): string {
  const override = trimmedString(config.apiBase);
  if (override) return override;
  return `https://api.${trimmedString(config.domain)}`;
}

export const coralogixCredentialSchema = z
  .object({
    apiKey: z.string({ message: 'coralogix connection has no apiKey' }).trim().min(1, 'coralogix connection has no apiKey'),
    domain: z.string().optional(),
    apiBase: z.string().optional(),
  })
  .passthrough();

export class CoralogixSourceFactory implements SourcePluginFactory<CoralogixPluginConfig> {
  readonly sourceId = 'coralogix';
  readonly integrationId = 'coralogix';
  readonly proxyKey = 'coralogix';
  readonly credentialSchema = coralogixCredentialSchema;

  create(pluginConfig: CoralogixPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new CoralogixPlugin(pluginConfig, deps.fetchImpl) : new CoralogixPlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(coralogixCredentialSchema, config, secrets);
    return this.create({ apiBase: coralogixApiBase(parsed), apiKey: parsed.apiKey }, deps);
  }
}
