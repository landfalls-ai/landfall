// integrations.service.ts — the Integrations surface (feature 018b). Holds the
// provider registry and runs health checks with user-supplied config. Real
// provider adapters register here in later waves; today the mock template is
// registered. NEVER holds real credentials — config is supplied per request from
// the wizard (persistence via the vault path is a later increment).
import { Injectable } from '@nestjs/common';
import {
  IntegrationRegistry,
  MockIntegrationAdapter,
  PagerDutyIntegrationAdapter,
  OpsgenieIntegrationAdapter,
  TelegramIntegrationAdapter,
  TeamsIntegrationAdapter,
  DatadogIntegrationAdapter,
  SlackIntegrationAdapter,
  type IntegrationConfigValues,
} from '@landfall/integrations';
import { PrismaService } from '@landfall/persistence';

@Injectable()
export class IntegrationsService {
  // Registered providers. Real adapters call their real API in verify(), but ONLY
  // with the user's wizard-supplied config at request time — never autonomously.
  // More providers (Opsgenie/Teams/Telegram/Datadog/Coralogix/GCP/Azure) register
  // here in later waves, each after an API research note.
  private readonly registry = new IntegrationRegistry()
    .register(new MockIntegrationAdapter())
    .register(new SlackIntegrationAdapter())
    .register(new PagerDutyIntegrationAdapter())
    .register(new OpsgenieIntegrationAdapter())
    .register(new TelegramIntegrationAdapter())
    .register(new TeamsIntegrationAdapter())
    .register(new DatadogIntegrationAdapter());

  constructor(private readonly prisma: PrismaService) {}

  /** Safe provider listing for the Integrations page (capabilities + schema, no secrets). */
  listProviders(capability?: string) {
    return { providers: this.registry.describe(capability as never) };
  }

  /** Run a provider health check with wizard-supplied config → connected / failed (approve / deny). */
  async healthCheck(slug: string, id: string, config: IntegrationConfigValues) {
    const org = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    const tenantId = org?.id ?? slug;
    return this.registry.runHealthCheck(id, config ?? {}, { tenantId });
  }
}
