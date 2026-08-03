import { Module } from '@nestjs/common';
import { IncidentsController } from './incidents.controller';
import { IncidentsService } from './incidents.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MailerService } from '../onboarding/mailer.service';

/**
 * Incident event backbone module (US7). Provides create / append-event /
 * get-timeline / get-state over an append-only, per-incident-ordered event
 * stream. Relies on the global PersistenceModule (Prisma), EventsModule
 * (OutboxService) and AuthModule (OpenFgaService/PoliciesGuard).
 */
@Module({
  controllers: [IncidentsController],
  // MailerService is provided directly rather than imported from
  // OnboardingModule (the usual pattern, e.g. auth.module) because
  // OnboardingModule imports THIS module — that would be a cycle. It is a
  // stateless transport over the global AppConfigService, so a second
  // instance shares everything that matters.
  providers: [IncidentsService, SessionAuthGuard, MailerService],
  exports: [IncidentsService],
})
export class IncidentsModule {}
