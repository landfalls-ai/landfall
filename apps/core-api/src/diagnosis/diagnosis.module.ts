import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { DiagnosisController } from './diagnosis.controller';
import { DiagnosisService } from './diagnosis.service';

@Module({
  imports: [IncidentsModule],
  controllers: [DiagnosisController],
  providers: [DiagnosisService, SessionAuthGuard],
  exports: [DiagnosisService],
})
export class DiagnosisModule {}
