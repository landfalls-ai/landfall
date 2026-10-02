// practice.module.ts — Demo sandbox (specs/20261002-124029-practice-rooms, code
// name `practice`): a member picks a scenario on the Incidents page, and the
// product builds a sandbox for that run, opens a real incident room marked as a
// demo, starts Beacon and keeps the simulation live. Ships dark behind
// `PRACTICE_ENABLED` (default `off`).
//
// Dual-imported into `AppModule` (core-api: the REST surface, and the start, which
// continues in that process) and `WorkerAppModule` (background-worker:
// `PracticeTickJob` is registered with `ScheduledJobRegistry` and only runs where
// `BACKGROUND_ROLES` includes `sweeps`), the `HeartbeatSweepModule` precedent.
//
// Every dependency is imported here directly, never relied on transitively (module
// visibility is not transitive): the incident backbone, the trigger core that opens
// the room, the integrations service and store that hold the run's room-scoped
// connection, and the diagnosis launcher that starts Beacon.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { TriggersModule } from '../triggers/triggers.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { DiagnosisModule } from '../diagnosis/diagnosis.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { PracticeController } from './practice.controller';
import { PracticeEngineService } from './practice-engine.service';
import { PracticeRunsService } from './practice-runs.service';
import { PracticeTickJob } from './practice-tick.job';

@Module({
  imports: [IncidentsModule, TriggersModule, IntegrationsModule, DiagnosisModule, AuditModule],
  controllers: [PracticeController],
  providers: [PracticeEngineService, PracticeRunsService, PracticeTickJob, SessionAuthGuard],
  exports: [PracticeRunsService],
})
export class PracticeModule {}
