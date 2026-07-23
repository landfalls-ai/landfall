import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { MagicLinkService } from './magic-link.service';
import { OnboardingController } from './onboarding.controller';
import { SessionAuthGuard } from './session-auth.guard';

/**
 * Native (app-level) onboarding module (US2): magic-link request/verify and
 * first-org creation. Depends on OrganizationsModule for org provisioning.
 * PersistenceModule + AppConfigModule are global.
 */
@Module({
  imports: [OrganizationsModule, IncidentsModule],
  controllers: [OnboardingController],
  providers: [MagicLinkService, SessionAuthGuard],
})
export class OnboardingModule {}
