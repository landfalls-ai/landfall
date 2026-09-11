// cortex-xdr/factory.ts — the Cortex XDR source factory (641-cortex-xdr-integration,
// epic #641, issue #648). Mirrors `sentry/factory.ts`'s shape: Cortex XDR has its own
// dedicated connection (own `integrationId`/`proxyKey`), unlike GuardDuty's shared `'aws'`
// key.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { CortexXdrPlugin, type CortexXdrPluginConfig } from './cortex-xdr.plugin';

// Key order matters: zod reports issues in schema order, and the first issue is the
// refusal reason — apiKey before apiKeyId before apiBase, matching the adapter's own
// `verify()` field-check order (M3: apiBase, not fqdn — the full-origin URL field).
export const cortexXdrCredentialSchema = z
  .object({
    apiKey: z.string({ message: 'cortex-xdr connection has no apiKey' }).trim().min(1, 'cortex-xdr connection has no apiKey'),
    apiKeyId: z.string({ message: 'cortex-xdr connection has no apiKeyId' }).trim().min(1, 'cortex-xdr connection has no apiKeyId'),
    apiBase: z.string({ message: 'cortex-xdr connection has no apiBase' }).trim().min(1, 'cortex-xdr connection has no apiBase'),
  })
  .passthrough();

export class CortexXdrSourceFactory implements SourcePluginFactory<CortexXdrPluginConfig> {
  readonly sourceId = 'cortex-xdr';
  readonly integrationId = 'cortex-xdr';
  readonly proxyKey = 'cortex-xdr';
  readonly credentialSchema = cortexXdrCredentialSchema;

  create(pluginConfig: CortexXdrPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new CortexXdrPlugin(pluginConfig, deps.fetchImpl) : new CortexXdrPlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(cortexXdrCredentialSchema, config, secrets);
    return this.create(
      {
        apiKey: parsed.apiKey,
        apiKeyId: parsed.apiKeyId,
        // M3: apiBase already stores the full origin (scheme + host); strip
        // any trailing slash so `${apiBase}/public_api/...` never produces a
        // doubled `//public_api/...`, matching sentryApiBase's own shape.
        apiBase: parsed.apiBase.replace(/\/+$/, ''),
      },
      deps,
    );
  }
}
