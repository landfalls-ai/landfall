import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';
import { KeycloakAdminService } from './keycloak-admin.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

/**
 * Per-org enterprise SSO module (US4/T048). Provides read/write of an org's
 * OIDC SSO config and best-effort Keycloak IdP brokering. Relies on the global
 * PersistenceModule (Prisma) and AuthModule (OpenFgaService/PoliciesGuard) and
 * AppConfigModule; imports AuditModule for the audit writer.
 */
@Module({
  imports: [AuditModule],
  controllers: [SsoController],
  providers: [SsoService, KeycloakAdminService, SessionAuthGuard],
})
export class SsoModule {}
