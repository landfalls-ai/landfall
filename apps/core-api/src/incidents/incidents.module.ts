import { Module } from '@nestjs/common';
import { IncidentsController } from './incidents.controller';
import { IncidentsService } from './incidents.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MailerService } from '../onboarding/mailer.service';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { RoomContextController } from './room-context.controller';
import { RoomContextService } from './room-context.service';
// specs/20261010-cost-guardrails: the per-organization cap on incidents declared by hand. The guard
// module imports only the observability audit module, so this edge cannot close a cycle.
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';

/**
 * Incident event backbone module (US7). Provides create / append-event /
 * get-timeline / get-state over an append-only, per-incident-ordered event
 * stream. Relies on the global PersistenceModule (Prisma), EventsModule
 * (OutboxService) and AuthModule (OpenFgaService/PoliciesGuard).
 */
@Module({
  imports: [AiGuardrailsModule],
  // RoomContextController (feature 20260921-101054): the room-scope reads. Its
  // service reads the citation and integration-config tables directly through
  // the global PrismaService rather than importing OrgMemoryModule /
  // IntegrationsModule, both of which import THIS module (see its header).
  controllers: [IncidentsController, RoomContextController],
  // MailerService is provided directly rather than imported from
  // OnboardingModule (the usual pattern, e.g. auth.module) because
  // OnboardingModule imports THIS module — that would be a cycle. It is a
  // stateless transport over the global AppConfigService, so a second
  // instance shares everything that matters.
  // AdmissionGateService is provided directly for the same reason MailerService
  // is: VettingModule (and SignalsModule) import THIS module, so importing them
  // back is a cycle. It reads only the two global modules, so a second instance
  // resolves the identical gate (#246).
  providers: [IncidentsService, SessionAuthGuard, MailerService, AdmissionGateService, RoomContextService],
  exports: [IncidentsService],
})
export class IncidentsModule {}
