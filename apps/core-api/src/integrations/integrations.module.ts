// integrations.module.ts — Integrations framework surface (feature 018b).
// Provider registry + health-check endpoints. Feature 041 (GitHub issue #120)
// wires the durable Postgres-backed ConfigStore + a SecretsBackend (AWS Secrets
// Manager by default, LocalStack in dev/CI) behind the SAME ConfigStore port —
// no caller changes. There is deliberately NO production fallback to an
// in-memory store (FR-018): PrismaConfigStore is the only ConfigStore binding.
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { AwsIntegrationAdapter, GithubAppAuth, GithubIntegrationAdapter } from '@landfall/integrations';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MailerService } from '../onboarding/mailer.service';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsController } from './integrations.controller';
import { GithubInstallationController } from './github-installation.controller';
import { IntegrationsService } from './integrations.service';
import { GithubRepoMappingService } from './github-repo-mapping.service';
import { CONFIG_STORE } from './config-store.token';
import { PrismaConfigStore } from './prisma-config-store';
import { SecretsBackend } from './secrets-backend.port';
import { AwsSecretsManagerBackend } from './aws-secrets-manager-backend';
import { InMemorySecretsBackend } from './in-memory-secrets-backend';
import { AwsOnboardingInfoService } from './aws-onboarding-info.service';
// 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state, a leaf
// module (PrismaService only) so this import cannot close a cycle.
import { SourceInstallModule } from '../marketplace/source-install.module';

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
  // Feature 20260818-202035 (US5, T032): IncidentsModule is a safe, direct
  // import (nothing in its own chain imports IntegrationsModule back).
  // SignalsModule is deliberately NOT imported here — SignalsModule →
  // TenantSignalsModule → IntegrationsModule already exists, confirmed by
  // direct re-read, so importing it back would close a genuine 3-module
  // cycle. A first attempt used forwardRef() on both ends (this codebase's
  // own established pattern for a real circular dependency, e.g.
  // edge.service.ts's RoomStateService) but app-module-graph.spec.ts still
  // failed to compile the real DI graph — the cycle here runs through THREE
  // modules (SignalsModule → TenantSignalsModule → IntegrationsModule →
  // SignalsModule), not two, and forwardRef on just one edge wasn't enough.
  // Rather than chase forwardRef placement across every edge,
  // GithubRepoMappingService avoids the dependency entirely: it calls
  // GithubAppAuth directly (already a plain, non-circular provider in THIS
  // module) instead of going through SignalsService/TenantPluginRegistry.
  imports: [IncidentsModule, SourceInstallModule],
  // Feature 20260818 (T013): GithubInstallationController is a SEPARATE
  // controller from IntegrationsController — it is deliberately NOT under
  // `@Controller('o/:slug/integrations')` because its callback route
  // (`GET /o/callback/github/install`) is GitHub's own fixed, platform-wide
  // Setup URL and cannot be slug-scoped (see that controller's header
  // comment and research D8(a)).
  controllers: [IntegrationsController, GithubInstallationController],
  providers: [
    IntegrationsService,
    GithubRepoMappingService,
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
    // Feature 20260818: GitHub. GithubAppAuth is the ONE platform-level App
    // credential (research D2) — both the adapter and the signals path
    // (`TenantCredentialResolver`) need the SAME instance, same reasoning as
    // AwsIntegrationAdapter above. Both classes are deliberately undecorated
    // (`@landfall/integrations` stays framework-agnostic), so — unlike
    // `AwsIntegrationAdapter`, whose sole constructor param is optional —
    // they're wired with explicit `useFactory` providers rather than bare
    // class tokens, since Nest's decorator-metadata reflection isn't
    // available to resolve `GithubIntegrationAdapter`'s required `GithubAppAuth`
    // param otherwise.
    { provide: GithubAppAuth, useFactory: (config: AppConfigService) => new GithubAppAuth(config), inject: [AppConfigService] },
    {
      provide: GithubIntegrationAdapter,
      useFactory: (auth: GithubAppAuth) => new GithubIntegrationAdapter(auth),
      inject: [GithubAppAuth],
    },
  ],
  // CONFIG_STORE + the AWS/GitHub adapters are exported so the signals path can
  // resolve a tenant's own credentials. This is the import that replaces
  // `createPluginRegistry({ aws: config.aws })` — configuration comes from the
  // organization's stored connections, never from process env (FR-028).
  exports: [IntegrationsService, CONFIG_STORE, AwsIntegrationAdapter, GithubAppAuth, GithubIntegrationAdapter],
})
export class IntegrationsModule {}
