import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OrganizationsModule } from '../organizations/organizations.module';

/**
 * Teammate invitations module (US3). Provides invite/list/revoke/accept.
 * Relies on the global PersistenceModule (Prisma), EventsModule (OutboxService)
 * and AppConfigModule; imports AuditModule for the audit writer and
 * OnboardingModule for the shared MailerService (this module used to build its
 * own nodemailer transport, which is how the invitation email drifted out of
 * the design system in the first place — one transport, one template library).
 */
@Module({
  imports: [AuditModule, OnboardingModule, OrganizationsModule],
  controllers: [InvitationsController],
  providers: [InvitationsService, SessionAuthGuard],
})
export class InvitationsModule {}
