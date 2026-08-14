// incident-share.module.ts — feature 037 (US3/US4). A leaf module (imported
// only by AppModule, imports IncidentsModule + OnboardingModule) so it never
// creates a circular dependency with either: IncidentsModule and
// OnboardingModule stay unaware this module exists.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from './incidents.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { IncidentShareController } from './incident-share.controller';
import { IncidentShareService } from './incident-share.service';
import { CliRefreshService } from '../tenant-idp/cli-refresh.service';

@Module({
  // `AuditModule` added for feature 114's `CliRefreshService` (Prisma +
  // config + SessionIssuer + audit — the last of which OnboardingModule does
  // not itself provide).
  imports: [IncidentsModule, OnboardingModule, AuditModule],
  controllers: [IncidentShareController],
  // `CliRefreshService` provided here directly rather than importing
  // `TenantIdpModule` — same precedent as `auth.module.ts`'s own
  // `OrgSignInService`/`CliRefreshService`: a DynamicModule import risks
  // double-registering controllers, and this service is fully stateless.
  providers: [IncidentShareService, CliRefreshService],
})
export class IncidentShareModule {}
