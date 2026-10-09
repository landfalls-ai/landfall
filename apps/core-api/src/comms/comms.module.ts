// comms.module.ts — stakeholder comms (feature 009). Event-sourced on the incident
// timeline (imports IncidentsModule); drafting + the egress gate come from
// @landfall/comms; the only registered adapter is dry-run/simulation (no real send).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { CommsController } from './comms.controller';
import { CommsService } from './comms.service';
import { PagingLinkService } from './paging-link.service';

@Module({
  // IntegrationsModule (feature 028): CommsService reads the per-tenant egress
  // posture to decide whether to register the real SlackCommsAdapter ahead of the
  // dry-run simulation adapter (default-OFF); it also resolves PagerDuty/Opsgenie
  // write access (195-paging-sync).
  imports: [IncidentsModule, IntegrationsModule],
  controllers: [CommsController],
  // AdmissionGateService (2026-09-28): the status-update draft quotes only the
  // findings the room admitted, under the tenant's effective gate. Provided
  // directly, not by importing VettingModule, for the reason IncidentsModule
  // gives: it needs only the two global modules, and a second stateless
  // instance resolves the identical gate.
  providers: [CommsService, PagingLinkService, SessionAuthGuard, AdmissionGateService],
  // PagingLinkService exported so TriggersModule (the room-link-note drafting
  // hook, T028/T042) can inject it without this module ever importing Triggers'.
  exports: [CommsService, PagingLinkService],
})
export class CommsModule {}
