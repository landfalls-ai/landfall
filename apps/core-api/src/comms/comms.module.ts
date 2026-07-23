// comms.module.ts — stakeholder comms (feature 009). Event-sourced on the incident
// timeline (imports IncidentsModule); drafting + the egress gate come from
// @landfall/comms; the only registered adapter is dry-run/simulation (no real send).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { CommsController } from './comms.controller';
import { CommsService } from './comms.service';

@Module({
  imports: [IncidentsModule],
  controllers: [CommsController],
  providers: [CommsService, SessionAuthGuard],
  exports: [CommsService],
})
export class CommsModule {}
