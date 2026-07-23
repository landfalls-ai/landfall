// integrations.service.ts — the Integrations surface (feature 018). Holds the
// provider registry, persists per-tenant config via a ConfigStore (in-memory dev
// store; a durable vault-backed store is the prod follow-up), and runs health
// checks. SECRET VALUES are never returned in listings. Real provider adapters call
// their real API in verify(), ONLY with the user's config — never autonomously.
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  InMemoryConfigStore,
  healthFreshness,
  IntegrationRegistry,
  MockIntegrationAdapter,
  PagerDutyIntegrationAdapter,
  OpsgenieIntegrationAdapter,
  TelegramIntegrationAdapter,
  TeamsIntegrationAdapter,
  DatadogIntegrationAdapter,
  CoralogixIntegrationAdapter,
  AzureIntegrationAdapter,
  GcpIntegrationAdapter,
  SlackIntegrationAdapter,
  partitionSecrets,
  validateConfig,
  type ConfigStore,
  type IntegrationConfigValues,
} from '@landfall/integrations';
import { PrismaService } from '@landfall/persistence';

@Injectable()
export class IntegrationsService {
  private readonly registry = new IntegrationRegistry()
    .register(new MockIntegrationAdapter())
    .register(new SlackIntegrationAdapter())
    .register(new PagerDutyIntegrationAdapter())
    .register(new OpsgenieIntegrationAdapter())
    .register(new TelegramIntegrationAdapter())
    .register(new TeamsIntegrationAdapter())
    .register(new DatadogIntegrationAdapter())
    .register(new CoralogixIntegrationAdapter())
    .register(new AzureIntegrationAdapter())
    .register(new GcpIntegrationAdapter());

  // Dev/test store. Prod: a durable, vault-backed ConfigStore (same port) — secrets
  // to the External Secrets/vault path, never a plaintext DB column.
  private readonly store: ConfigStore = new InMemoryConfigStore();

  constructor(private readonly prisma: PrismaService) {}

  private async tenantId(slug: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    return org?.id ?? slug;
  }

  /** Provider listing merged with per-tenant configured status + health freshness (NO secret values). */
  async listProviders(slug: string, capability?: string) {
    const tenantId = await this.tenantId(slug);
    const configured = new Map((await this.store.list(tenantId)).map((c) => [c.integrationId, c]));
    const now = Date.now();
    const providers = this.registry.describe(capability as never).map((p) => {
      const c = configured.get(p.id);
      return {
        ...p,
        configured: c?.configured ?? false,
        secretKeys: c?.secretKeys ?? [],
        nonSecrets: c?.nonSecrets ?? {},
        lastHealthCheckAt: c?.lastHealthCheckAt ?? null,
        lastHealthStatus: c?.lastHealthStatus ?? null,
        // 'never' until first checked; 'stale' once a passing check ages out (creds expire).
        healthFreshness: healthFreshness(c?.lastHealthCheckAt ?? null, now).freshness,
      };
    });
    return { providers };
  }

  /** Persist a provider's config: validate → partition secrets → store (secrets never returned). */
  async configure(slug: string, id: string, config: IntegrationConfigValues) {
    const adapter = this.registry.get(id);
    if (!adapter) throw new BadRequestException(`unknown integration "${id}"`);
    const v = validateConfig(adapter.configSchema, config ?? {});
    if (!v.ok) throw new BadRequestException(`missing required: ${v.missing.join(', ')}`);
    const { secrets, nonSecrets } = partitionSecrets(adapter.configSchema, config ?? {});
    const tenantId = await this.tenantId(slug);
    await this.store.save(tenantId, {
      integrationId: id, configured: true, nonSecrets, secretKeys: Object.keys(secrets), secrets, configuredAt: new Date().toISOString(),
    });
    return { integrationId: id, configured: true, secretKeys: Object.keys(secrets) };
  }

  /** Run a provider health check with wizard-supplied config → connected / failed (approve / deny). */
  async healthCheck(slug: string, id: string, config: IntegrationConfigValues) {
    const tenantId = await this.tenantId(slug);
    const result = await this.registry.runHealthCheck(id, config ?? {}, { tenantId });
    // Record the outcome on a configured integration so the dashboard can flag staleness (019d).
    // No-op for an unconfigured provider (a pre-save "Test connection").
    await this.store.recordHealth(tenantId, id, result.status === 'connected' ? 'connected' : 'failed', new Date().toISOString());
    return result;
  }
}
