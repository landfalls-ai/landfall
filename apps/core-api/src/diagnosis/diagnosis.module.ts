import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { SignalsModule } from '../signals/signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { DiagnosisController } from './diagnosis.controller';
import { DiagnosisService } from './diagnosis.service';
import { ChatReactionService } from './chat-reaction.service';

@Module({
  imports: [IncidentsModule, DashboardsModule, SignalsModule],
  controllers: [DiagnosisController],
  // ChatReactionService (feature 026) subscribes to incident events on the global
  // NATS bus at init and reacts to human chat questions.
  providers: [DiagnosisService, ChatReactionService, SessionAuthGuard],
  exports: [DiagnosisService],
})
export class DiagnosisModule {}
