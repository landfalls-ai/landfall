// remediation.module.ts — approval-gated remediation execution (feature 007).
// Event-sourced on the incident timeline (imports IncidentsModule); the executor
// uses @landfall/remediation's guard + a dry-run SimulationWriteAdapter (no real
// production writes in this feature).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { RemediationController } from './remediation.controller';
import { RemediationService } from './remediation.service';

@Module({
  imports: [IncidentsModule],
  controllers: [RemediationController],
  providers: [RemediationService, SessionAuthGuard],
  exports: [RemediationService],
})
export class RemediationModule {}
