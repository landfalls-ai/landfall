// azure-monitor/factory.ts — the Azure Monitor source factory (story #278, epic #275).
//
// `sourceId` is `'azure-monitor'`, distinct from `integrationId`/`proxyKey` (`'azure'`) —
// senior design review S1: claiming the bare `'azure'` source id would foreclose a future
// second Azure-side source (Sentinel, Defender for Cloud, Resource Graph) without a rename +
// `PRIMARY_SOURCE_OVERRIDES` migration, exactly the class of bug epic #627's own M1 finding
// fixed for AWS. `proxyKey` is integration-shaped (`'azure'`), not source-shaped, mirroring
// `GuardDutySourceFactory.proxyKey === 'aws'` (#627's M2 lesson).
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, parseStoredConfig, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { AzureMonitorPlugin, type AzureMonitorPluginConfig } from './azure-monitor.plugin';

const LOGIN_HOST = 'https://login.microsoftonline.com';
const ARM_SCOPE = 'https://management.azure.com/.default';

/** Same three keys `AzureIntegrationAdapter.configSchema` already collects. */
export const azureMonitorCredentialSchema = z
  .object({
    tenantId: z.string({ message: 'azure connection has no tenantId' }).trim().min(1, 'azure connection has no tenantId'),
    clientId: z.string({ message: 'azure connection has no clientId' }).trim().min(1, 'azure connection has no clientId'),
    clientSecret: z
      .string({ message: 'azure connection has no clientSecret' })
      .trim()
      .min(1, 'azure connection has no clientSecret'),
    armBase: z.string().optional(),
  })
  .passthrough();

export class AzureMonitorSourceFactory implements SourcePluginFactory<AzureMonitorPluginConfig> {
  readonly sourceId = 'azure-monitor';
  readonly integrationId = 'azure';
  readonly proxyKey = 'azure';
  readonly credentialSchema = azureMonitorCredentialSchema;

  create(pluginConfig: AzureMonitorPluginConfig, deps: FactoryDeps = {}): SourcePlugin {
    return deps.fetchImpl ? new AzureMonitorPlugin(pluginConfig, deps.fetchImpl) : new AzureMonitorPlugin(pluginConfig);
  }

  /**
   * Exchanges the OAuth2 client-credentials token exactly once per cache miss (research.md
   * R2). ARM-scoped only — senior design review M1: Log Analytics is queried through ARM's
   * own query proxy, never a second token/audience.
   */
  async buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, deps: FactoryDeps): Promise<SourcePlugin> {
    const parsed = parseStoredConfig(azureMonitorCredentialSchema, config, secrets);
    const f = deps.fetchImpl ?? fetch;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: parsed.clientId,
      client_secret: parsed.clientSecret,
      scope: ARM_SCOPE,
    });
    let res: Response;
    try {
      res = await f(`${LOGIN_HOST}/${encodeURIComponent(parsed.tenantId)}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch (e) {
      throw new SourceConfigError('invalid-config', `azure token exchange failed: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error_description?: string; error?: string };
      throw new SourceConfigError('invalid-config', `azure token exchange HTTP ${res.status}: ${err.error_description ?? err.error ?? 'rejected'}`);
    }
    const tok = (await res.json()) as { access_token?: string };
    if (!tok.access_token) throw new SourceConfigError('invalid-config', 'azure: no access_token returned');
    return this.create({ accessToken: tok.access_token, ...(parsed.armBase ? { armBase: parsed.armBase } : {}) }, deps);
  }
}
