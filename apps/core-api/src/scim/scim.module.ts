import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { ScimController } from './scim.controller';
import { ScimAdminController } from './scim-admin.controller';
import { ScimService } from './scim.service';
import { ScimTokenGuard } from './scim-token.guard';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

/**
 * Inbound SCIM 2.0 provisioning module (US6, T063–T066).
 *
 * Exposes two surfaces: the owner/admin enable/disable endpoints
 * (`/o/:slug/scim/*`, guarded by the native session + OpenFGA admin policy) and
 * the per-org-token-authenticated SCIM service (`/scim/v2/:orgSlug/*`). Relies
 * on the global PersistenceModule (Prisma), AuthModule
 * (OpenFgaService/PoliciesGuard) and AppConfigModule; imports AuditModule for
 * the audit writer.
 */
@Module({
  imports: [AuditModule],
  controllers: [ScimAdminController, ScimController],
  providers: [ScimService, ScimTokenGuard, SessionAuthGuard],
})
export class ScimModule {}
