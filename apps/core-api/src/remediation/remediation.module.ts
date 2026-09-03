// remediation.module.ts — approval-gated remediation execution (feature 007).
// Event-sourced on the incident timeline (imports IncidentsModule); the executor
// uses @landfall/remediation's guard + a dry-run SimulationWriteAdapter (no real
// production writes in this feature).
// remediation.module.ts — remediation suggestions (feature 007, suggest-only since
// 20260903-223324). No executor, no adapters: Landfall never approves or runs a
// remediation.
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
