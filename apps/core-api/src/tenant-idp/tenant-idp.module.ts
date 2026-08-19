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
import { ScheduleModule } from '@nestjs/schedule';
import { AppConfigService, validatedFlag } from '@landfall/config';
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
import { CliHandoffController } from './cli-handoff.controller';
import { CliRefreshController } from './cli-refresh.controller';
import { CliRefreshService } from './cli-refresh.service';
import { SessionRefreshController } from './session-refresh.controller';
import { CliHandoffGrantService } from './cli-handoff-grant.service';
import { CliHandoffSweepService } from './cli-handoff-sweep.service';
import { SsoPolicyController } from './sso-policy.controller';
import { OrgSignInService } from './org-signin.service';
import { OrgSignInController } from './org-signin.controller';
import { KeycloakAuthService } from './keycloak-auth.service';
import { KeycloakAuthController } from './keycloak-auth.controller';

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
    // Hardening pass (issue #166): schema-validated read, not raw process.env.
    const enabled = validatedFlag('TENANT_IDP_ENABLED');
    return {
      module: TenantIdpModule,
      // ScheduleModule.forRoot() — feature 105: this module needs its OWN
      // registration rather than relying on McpGatewayModule's (which only
      // exists when MCP_GATEWAY_ENABLED is set). See
      // cli-handoff-sweep.service.ts's header for why. Importing a
      // `@Global()` dynamic module like this from more than one place in the
      // app is the standard, documented-safe NestJS pattern.
      imports: [AuditModule, OnboardingModule, IntegrationsModule, ScheduleModule.forRoot()],
      controllers: [
        // ── Feature 045, MOUNTED UNCONDITIONALLY — deliberately outside the
        //    `enabled` ternary below.
        //
        //    `TENANT_IDP_ENABLED` is false by DEFAULT and governs whether
        //    CUSTOMERS may federate. These two routes are orthogonal to that:
        //    the branch lookup must answer for every organization, including a
        //    plain password one and Landfall's own internal one, and the
        //    Keycloak round trip is the PERSONNEL path, which has nothing to do
        //    with customer federation. Behind the flag, the org-first sign-in
        //    screen would 404 on every default deployment.
        //
        //    The platform switch still wins where it should: `tenantIdpEnabled`
        //    is passed straight into `resolveAuthBranch`, whose step 2
        //    short-circuits to password regardless of what the database says.
        //
        //    Feature 103: `CliHandoffController` joins this unconditional block
        //    for the identical reason. It used to be mounted INSIDE
        //    `TenantAuthController`, behind the `enabled` ternary below — which
        //    meant `landfall login` 404'd on every deployment that hadn't
        //    explicitly turned tenant-IdP federation on (confirmed live against
        //    api.landfalls.ai and api-dev.landfalls.ai, 2026-08-11). It mints a
        //    CLI session from an ALREADY-AUTHENTICATED browser session — native
        //    password, tenant OIDC, or Keycloak — and has nothing to do with
        //    whether customer federation is switched on. DO NOT move it back
        //    into the `enabled` array below; see cli-handoff.controller.ts.
        //
        //    Feature 104: `CliRefreshController` joins the same unconditional
        //    block, for the same reason — it's the SAME credential family as
        //    the handoff above, just a second lifecycle operation on it.
        //
        //    Feature 114: `SessionRefreshController` joins for the identical
        //    reason again — the web SPA's own silent-refresh/revoke, delegating
        //    100% of its logic to the same `CliRefreshService` above.
        OrgSignInController,
        KeycloakAuthController,
        CliHandoffController,
        CliRefreshController,
        SessionRefreshController,
        ...(enabled
          ? [TenantIdpAdminController, DomainClaimController, TenantAuthController, SsoPolicyController]
          : []),
      ],
      providers: [
        OrgSignInService,
        KeycloakAuthService,
        IdentityResolverService,
        SignInStateStore,
        OidcClientFactory,
        TenantIdpService,
        TenantAuthService,
        CliRefreshService,
        CliHandoffGrantService,
        CliHandoffSweepService,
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
      exports: [
        IdentityResolverService,
        SsoPolicyService,
        TenantAuthService,
        // Feature 045: `PasswordAuthModule` re-resolves the branch on
        // `POST /auth/login` and on the org switch. It uses THIS instance —
        // there must be exactly one caller of `resolveAuthBranch` (SC-005).
        OrgSignInService,
      ],
    };
  }
}
