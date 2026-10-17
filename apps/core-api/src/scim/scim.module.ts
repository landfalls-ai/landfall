import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { ScimController } from './scim.controller';
import { ScimAdminController } from './scim-admin.controller';
import { ScimService } from './scim.service';
import { ScimTokenGuard } from './scim-token.guard';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { EntitlementsGuard } from '../billing/entitlements.guard';
import { MemberContactCoreModule } from '../member-contact/member-contact-core.module';

/**
 * Inbound SCIM 2.0 provisioning module (US6, T063–T066; group→role mappings
 * added by 594-scim-onboarding/#597).
 *
 * Exposes two surfaces: the owner/admin enable/disable + group-mapping
 * endpoints (`/o/:slug/scim/*`, guarded by the native session + OpenFGA admin
 * policy + `EntitlementsGuard`'s `scim` entitlement) and the
 * per-org-token-authenticated SCIM service (`/scim/v2/:orgSlug/*`). Relies on
 * the global PersistenceModule (Prisma), AuthModule
 * (OpenFgaService/PoliciesGuard) and AppConfigModule (both marked `@Global()`,
 * so `MeService`/`EntitlementsGuard`'s own dependencies resolve without this
 * module needing to import `OnboardingModule` and risk a circular import back
 * through `OrganizationsModule`); imports AuditModule for the audit writer.
 */
@Module({
  // MemberContactCoreModule: deprovision erases contact details in its own
  // transaction (specs/20261017-oncall-contact-details, plan.md M1).
  imports: [AuditModule, MemberContactCoreModule],
  controllers: [ScimAdminController, ScimController],
  providers: [ScimService, ScimTokenGuard, SessionAuthGuard, MeService, EntitlementsGuard],
})
export class ScimModule {}
