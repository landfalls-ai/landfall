import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { SignalsModule } from '../signals/signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
// feature 034: both agent-context assembly boundaries need the tenant's
// EFFECTIVE admission gate (product switch AND tenant flag) before they can
// filter a turn's context. VettingModule exports AdmissionService for exactly
// this — the same module that already owns the quarantine half of the filter.
import { VettingModule } from '../vetting/vetting.module';
// Feature 054: ports.orgMemory (diagnosis) and the chat lookup both call
// OrgMemoryReadService — the one read seam every consumer shares (R14).
import { OrgMemoryModule } from '../org-memory/org-memory.module';
import { DiagnosisController } from './diagnosis.controller';
import { DiagnosisService } from './diagnosis.service';
import { ChatReactionService } from './chat-reaction.service';
import { SharedRateWindow } from './shared-rate-window';

@Module({
  imports: [IncidentsModule, DashboardsModule, SignalsModule, VettingModule, OrgMemoryModule],
  controllers: [DiagnosisController],
  // ChatReactionService (feature 026) subscribes to incident events on the global
  // NATS bus at init and reacts to human chat questions. SharedRateWindow
  // (feature 20260818-202035, T002) is its cross-instance-safe rate limiter.
  providers: [DiagnosisService, ChatReactionService, SessionAuthGuard, SharedRateWindow],
  exports: [DiagnosisService],
})
export class DiagnosisModule {}
