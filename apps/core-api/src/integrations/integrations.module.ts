// integrations.module.ts — Integrations framework surface (feature 018b).
// Provider registry + health-check endpoints. Feature 041 (GitHub issue #120)
// wires the durable Postgres-backed ConfigStore + a SecretsBackend (AWS Secrets
// Manager by default, LocalStack in dev/CI) behind the SAME ConfigStore port —
// no caller changes. There is deliberately NO production fallback to an
// in-memory store (FR-018): PrismaConfigStore is the only ConfigStore binding.
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { CONFIG_STORE } from './config-store.token';
import { PrismaConfigStore } from './prisma-config-store';
import { SecretsBackend } from './secrets-backend.port';
import { AwsSecretsManagerBackend } from './aws-secrets-manager-backend';
import { InMemorySecretsBackend } from './in-memory-secrets-backend';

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
    { provide: SecretsBackend, useFactory: secretsBackendFactory, inject: [AppConfigService] },
    { provide: CONFIG_STORE, useClass: PrismaConfigStore },
  ],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
