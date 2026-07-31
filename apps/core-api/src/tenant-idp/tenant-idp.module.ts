// tenant-idp.module.ts — feature 043, task T033.
//
// When `TENANT_IDP_ENABLED` is false (the DEFAULT — FR-054), **no controller is
// mounted at all**: the routes do not exist and return 404, which is a stronger
// posture than a runtime 403 on an internet-facing, unauthenticated surface.
// The same pattern as feature 040's `SelfMonitoringModule.register()`.
//
// The SERVICES are always provided, because `IdentityResolverService` is used
// by the dual-write paths (registration, invitations, SCIM) regardless of
// whether tenant federation is switched on.

import { DynamicModule, Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { AuditModule } from '@landfall/observability';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SecretsBackend } from '../integrations/secrets-backend.port';
import { AwsSecretsManagerBackend } from '../integrations/aws-secrets-manager-backend';
import { InMemorySecretsBackend } from '../integrations/in-memory-secrets-backend';
import { EntitlementsGuard } from '../billing/entitlements.guard';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IdentityResolverService } from './identity-resolver.service';
import { SignInStateStore } from './sign-in-state.store';
import { OidcClientFactory } from './oidc-client.factory';
import { TenantIdpService } from './tenant-idp.service';
import { TenantAuthService } from './tenant-auth.service';
import { DomainClaimService } from './domain-claim.service';
import { SsoPolicyService } from './sso-policy.service';
import { TenantIdpAdminController } from './tenant-idp-admin.controller';
import { DomainClaimController } from './domain-claim.controller';
import { TenantAuthController } from './tenant-auth.controller';
import { SsoPolicyController } from './sso-policy.controller';

/** Mirrors `IntegrationsModule`'s factory so both resolve the same backend. */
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

@Module({})
export class TenantIdpModule {
  static register(): DynamicModule {
    const enabled = process.env['TENANT_IDP_ENABLED'] === 'true';
    return {
      module: TenantIdpModule,
      imports: [AuditModule, OnboardingModule, IntegrationsModule],
      controllers: enabled
        ? [TenantIdpAdminController, DomainClaimController, TenantAuthController, SsoPolicyController]
        : [],
      providers: [
        IdentityResolverService,
        SignInStateStore,
        OidcClientFactory,
        TenantIdpService,
        TenantAuthService,
        DomainClaimService,
        SsoPolicyService,
        EntitlementsGuard,
        SessionAuthGuard,
        {
          provide: SecretsBackend,
          useFactory: secretsBackendFactory,
          inject: [AppConfigService],
        },
      ],
      exports: [IdentityResolverService, SsoPolicyService, TenantAuthService],
    };
  }
}
