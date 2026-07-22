import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { DiagnosisController } from './diagnosis.controller';
import { DiagnosisService } from './diagnosis.service';

@Module({
  imports: [IncidentsModule, DashboardsModule],
  controllers: [DiagnosisController],
  providers: [DiagnosisService, SessionAuthGuard],
  exports: [DiagnosisService],
})
export class DiagnosisModule {}
