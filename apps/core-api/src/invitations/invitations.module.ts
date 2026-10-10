import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OrganizationsModule } from '../organizations/organizations.module';
import { CliRefreshService } from '../tenant-idp/cli-refresh.service';
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';

/**
 * Teammate invitations module (US3). Provides invite/list/revoke/accept.
 * Relies on the global PersistenceModule (Prisma), EventsModule (OutboxService)
 * and AppConfigModule; imports AuditModule for the audit writer and
 * OnboardingModule for the shared MailerService (this module used to build its
 * own nodemailer transport, which is how the invitation email drifted out of
 * the design system in the first place — one transport, one template library).
 */
@Module({
  imports: [AuditModule, OnboardingModule, OrganizationsModule, AiGuardrailsModule],
  controllers: [InvitationsController],
  // `CliRefreshService` provided here directly (feature 114) — same
  // stateless-second-instance precedent `auth.module.ts` already established.
  providers: [InvitationsService, SessionAuthGuard, CliRefreshService],
})
export class InvitationsModule {}
