import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { OnboardingController } from './onboarding.controller';
import { MeController } from './me.controller';
import { MeService } from './me.service';
import { SessionAuthGuard } from './session-auth.guard';
import { SessionIssuer } from './session-issuer.service';
import { MailerService } from './mailer.service';

/**
 * First-org creation for an already-authenticated caller, plus the
 * self-scoped current-user profile surface (feature 031 US3: GET/PATCH /me).
 * Also hosts SessionIssuer + MailerService, shared by every credential path
 * (native register/login, incident-scoped invites, password reset) that
 * needs to sign a session or send mail. Depends on OrganizationsModule for
 * org provisioning. PersistenceModule + AppConfigModule are global.
 */
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';

@Module({
  imports: [OrganizationsModule, IncidentsModule, AiGuardrailsModule],
  controllers: [OnboardingController, MeController],
  providers: [MeService, SessionAuthGuard, SessionIssuer, MailerService],
  exports: [SessionIssuer, MailerService, MeService],
})
export class OnboardingModule {}
