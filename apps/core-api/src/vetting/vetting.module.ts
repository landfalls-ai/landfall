// vetting.module.ts — wires the confidence & context-vetting feature (029). A
// thin NestJS module over the pure @landfall/vetting lib: the controller exposes
// flag/vote/restore/override/path + read projections; the service appends the
// event-sourced vetting events and applies the corroborated quarantine policy.
// Reuses IncidentsModule (timeline append/read + RLS tenancy + realtime fan-out).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { VettingController } from './vetting.controller';
import { VettingService } from './vetting.service';

@Module({
  imports: [IncidentsModule],
  controllers: [VettingController],
  providers: [VettingService, SessionAuthGuard],
  exports: [VettingService],
})
export class VettingModule {}
