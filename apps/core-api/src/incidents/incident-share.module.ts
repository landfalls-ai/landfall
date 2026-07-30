// incident-share.module.ts — feature 037 (US3/US4). A leaf module (imported
// only by AppModule, imports IncidentsModule + OnboardingModule) so it never
// creates a circular dependency with either: IncidentsModule and
// OnboardingModule stay unaware this module exists.
import { Module } from '@nestjs/common';
import { IncidentsModule } from './incidents.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { IncidentShareController } from './incident-share.controller';
import { IncidentShareService } from './incident-share.service';

@Module({
  imports: [IncidentsModule, OnboardingModule],
  controllers: [IncidentShareController],
  providers: [IncidentShareService],
})
export class IncidentShareModule {}
