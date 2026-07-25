// comms.module.ts — stakeholder comms (feature 009). Event-sourced on the incident
// timeline (imports IncidentsModule); drafting + the egress gate come from
// @landfall/comms; the only registered adapter is dry-run/simulation (no real send).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { CommsController } from './comms.controller';
import { CommsService } from './comms.service';

@Module({
  // IntegrationsModule (feature 028): CommsService reads the per-tenant egress
  // posture to decide whether to register the real SlackCommsAdapter ahead of the
  // dry-run simulation adapter (default-OFF).
  imports: [IncidentsModule, IntegrationsModule],
  controllers: [CommsController],
  providers: [CommsService, SessionAuthGuard],
  exports: [CommsService],
})
export class CommsModule {}
