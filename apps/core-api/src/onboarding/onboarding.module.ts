import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { MagicLinkService } from './magic-link.service';
import { OnboardingController } from './onboarding.controller';
import { MeController } from './me.controller';
import { MeService } from './me.service';
import { SessionAuthGuard } from './session-auth.guard';
import { SessionIssuer } from './session-issuer.service';
import { MailerService } from './mailer.service';

/**
 * Native (app-level) onboarding module (US2): magic-link request/verify and
 * first-org creation. Also hosts the self-scoped current-user profile surface
 * (feature 031 US3: GET/PATCH /me). Depends on OrganizationsModule for org
 * provisioning. PersistenceModule + AppConfigModule are global.
 */
@Module({
  imports: [OrganizationsModule, IncidentsModule],
  controllers: [OnboardingController, MeController],
  providers: [MagicLinkService, MeService, SessionAuthGuard, SessionIssuer, MailerService],
  exports: [SessionIssuer, MailerService],
})
export class OnboardingModule {}
