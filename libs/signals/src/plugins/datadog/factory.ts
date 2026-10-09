// datadog/factory.ts — the Datadog source factory (pluggable-core US4, R16). `buildFrom`
// is the `source === 'datadog'` arm moved from core-api's `tenant-credential-resolver.ts`;
// `datadogApiBase` (FR-009: the api base is DERIVED from the wizard's `site`, an explicit
// `apiBase` override wins) moved with it.
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { parseStoredConfig, trimmedString, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { DatadogPlugin, type DatadogPluginConfig } from './datadog.plugin';

/** Datadog's default site, matching `DatadogIntegrationAdapter`'s own default, so a
 * pre-046 row that never had a `site` field resolves identically (FR-009). */
const DATADOG_DEFAULT_SITE = 'datadoghq.com';

/**
 * FR-009: the signals plugin reads the SAME stored connection the integrations wizard
 * writes. The plugin wants an `apiBase`; the wizard collects a `site`. The base is
 * therefore DERIVED rather than stored as a second field. An explicit `apiBase` override
 * wins when present — that is how the simulation harness points at its mock Datadog.
 */
export function datadogApiBase(config: Record<string, unknown>): string {
  const override = trimmedString(config.apiBase);
  if (override) return override;
  const site = trimmedString(config.site) || DATADOG_DEFAULT_SITE;
  return `https://api.${site}`;
}

export const datadogCredentialSchema = z
  .object({
    apiKey: z.string({ message: 'datadog connection has no apiKey' }).trim().min(1, 'datadog connection has no apiKey'),
    appKey: z.string().optional(),
    site: z.string().optional(),
    apiBase: z.string().optional(),
  })
  .passthrough();

export class DatadogSourceFactory implements SourcePluginFactory<DatadogPluginConfig> {
  readonly sourceId = 'datadog';
  readonly integrationId = 'datadog';
  readonly proxyKey = 'datadog';
  readonly credentialSchema = datadogCredentialSchema;

  create(pluginConfig: DatadogPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return new DatadogPlugin(deps.fetchImpl ? { ...pluginConfig, fetchImpl: deps.fetchImpl } : pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    const parsed = parseStoredConfig(datadogCredentialSchema, config, secrets);
    return this.create(
      {
        apiBase: datadogApiBase(parsed),
        apiKey: parsed.apiKey,
        appKey: typeof parsed.appKey === 'string' ? parsed.appKey : '',
      },
      // specs/107-url-read-time-revalidation (senior design review M8): the
      // plan's claimed threading location (tenant-credential-resolver.ts,
      // "alongside apiBase/apiKey/appKey") no longer exists — this
      // construction moved here during the pluggable-core refactor. `deps`
      // was previously discarded (`_deps`); it is now the real seam.
      deps,
    );
  }
}
