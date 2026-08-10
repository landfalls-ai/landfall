// integrations.module.ts — Integrations framework surface (feature 018b).
// Provider registry + health-check endpoints. Feature 041 (GitHub issue #120)
// wires the durable Postgres-backed ConfigStore + a SecretsBackend (AWS Secrets
// Manager by default, LocalStack in dev/CI) behind the SAME ConfigStore port —
// no caller changes. There is deliberately NO production fallback to an
// in-memory store (FR-018): PrismaConfigStore is the only ConfigStore binding.
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { AwsIntegrationAdapter } from '@landfall/integrations';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MailerService } from '../onboarding/mailer.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { CONFIG_STORE } from './config-store.token';
import { PrismaConfigStore } from './prisma-config-store';
import { SecretsBackend } from './secrets-backend.port';
import { AwsSecretsManagerBackend } from './aws-secrets-manager-backend';
import { InMemorySecretsBackend } from './in-memory-secrets-backend';
import { AwsOnboardingInfoService } from './aws-onboarding-info.service';

function secretsBackendFactory(config: AppConfigService): SecretsBackend {
  const { backend } = config.integrationSecrets;
  switch (backend) {
    case 'aws':
      return new AwsSecretsManagerBackend(config);
    case 'memory':
      return new InMemorySecretsBackend(config.nodeEnv);
    case 'vault':
      throw new Error('INTEGRATION_SECRETS_BACKEND=vault is not implemented in this release');
  }
}

@Module({
  controllers: [IntegrationsController],
  providers: [
    IntegrationsService,
    SessionAuthGuard,
    // MailerService provided directly rather than importing OnboardingModule:
    // OnboardingModule → OrganizationsModule → DemoModule → THIS module is an
    // existing chain, so that import would close a cycle. The service is a
    // stateless transport over the global AppConfigService.
    MailerService,
    { provide: SecretsBackend, useFactory: secretsBackendFactory, inject: [AppConfigService] },
    { provide: CONFIG_STORE, useClass: PrismaConfigStore },
    // Feature 046: AWS is now a configurable provider like any other. The adapter
    // is a provider (not a `new` in the service) because the signals path also
    // needs it — `TenantCredentialResolver` calls `resolveCredentials()` to turn a
    // stored role connection into short-lived credentials (FR-026b), and both must
    // agree on what a valid AWS connection is.
    AwsIntegrationAdapter,
    // Feature 081: the platform-principal answer for `landfall connect aws` —
    // derived from this deployment's own identity, cached, secretless.
    AwsOnboardingInfoService,
  ],
  // CONFIG_STORE + the AWS adapter are exported so the signals path can resolve a
  // tenant's own credentials. This is the import that replaces
  // `createPluginRegistry({ aws: config.aws })` — configuration comes from the
  // organization's stored connections, never from process env (FR-028).
  exports: [IntegrationsService, CONFIG_STORE, AwsIntegrationAdapter],
})
export class IntegrationsModule {}
