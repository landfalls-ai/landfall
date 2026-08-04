import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { DiagnosisModule } from '../diagnosis/diagnosis.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IngestTokenGuard } from './ingest-token.guard';
import {
  TriggerIngestController,
  TriggersController,
} from './triggers.controller';
import { TriggersService } from './triggers.service';
import { MultiSourceTriggersService } from './multi-source.service';
import {
  MultiSourceTriggerController,
  SimilarIncidentsController,
} from './multi-source.controller';

/**
 * Trigger gateway module (feature 002, US1). Turns automated (ingest-token) and
 * manual (session) triggers into tenant-scoped incidents seeded on the existing
 * event backbone. Imports {@link IncidentsModule} for the incident create/append
 * backbone and AuditModule for the audit writer; relies on the global
 * PersistenceModule (Prisma), AppConfigModule and AuthModule
 * (OpenFgaService/PoliciesGuard).
 */
@Module({
  imports: [IncidentsModule, AuditModule, DiagnosisModule],
  controllers: [
    TriggerIngestController,
    TriggersController,
    MultiSourceTriggerController,
    SimilarIncidentsController,
  ],
  providers: [TriggersService, MultiSourceTriggersService, IngestTokenGuard, SessionAuthGuard],
  // Exported for EdgeModule's join-before-create resolver (story #192, task
  // #235), which opens a provisional incident through the SAME ingest path
  // rather than growing a second way to create one.
  exports: [TriggersService],
})
export class TriggersModule {}
