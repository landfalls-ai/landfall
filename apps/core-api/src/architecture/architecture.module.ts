// architecture.module.ts — 20260825-architecture-auto-mapping (T001/T014).
//
// Dual-imported into BOTH apps/core-api/src/app.module.ts AND
// apps/core-api/src/worker/worker-app.module.ts — the VoiceModule/OrgMemoryModule precedent
// (verified against live source during `/speckit.analyze`, contracts/mapping-pass-lifecycle.md
// "Process boundary"). The controller/read/trigger surface needs core-api's HTTP routing; the
// scheduled job and the connection-changed reactor listener need to exist in every process
// but only ever ACT inside background-worker, via the same `runsBackgroundRole()` runtime gate
// every other ScheduledJob/reactor in this codebase uses.
//
// Deliberately does NOT import IntegrationsModule directly (research R4/M4): SignalsModule ->
// TenantSignalsModule already exports TenantPluginRegistry (which itself depends on
// IntegrationsModule internally) — importing SignalsModule alone is enough to inject
// TenantPluginRegistry/SignalsService here, without this module joining the
// IntegrationsModule<->SignalsModule cycle `github-repo-mapping.service.ts`'s own header
// documents (that cycle is specific to IntegrationsModule trying to import SignalsModule back;
// a new, separate module importing SignalsModule does not recreate it).
//
// `MappingPassConsumerService` (the durable on-demand queue consumer) is DELIBERATELY NOT a
// provider of this module — it is registered as a root `provider` of `WorkerAppModule` only,
// mirroring `DiagnosisConsumerService`'s own placement exactly (senior design review M6,
// research R16).
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { EventsModule } from '@landfall/events';
import { PersistenceModule } from '@landfall/persistence';
import { SignalsModule } from '../signals/signals.module';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';
import { MappingPassReadService } from './mapping-pass-read.service';
import { MappingPassTriggerService } from './mapping-pass-trigger.service';
import { MappingPassesController } from './mapping-passes.controller';
import { AwsInferenceService } from './aws-inference.service';
import { GithubInferenceService } from './github-inference.service';
import { MappingPassService } from './mapping-pass.service';
import { MappingPassSweepJob } from './mapping-pass-sweep.job';
import { IntegrationConnectedListener } from './integration-connected.listener';
import { ObservationRetentionService } from './observation-retention.service';
import { ARCHITECTURE_MAP_WRITE_PORT } from './architecture-map-write.port';
// specs/20260825-architecture-map (plan.md's "M8 resolution, post-merge"
// note): the sibling feature's real implementation, replacing the Noop
// binding this module shipped with before that feature existed on `dev`.
import { RealArchitectureMapWritePort } from './real-architecture-map-write-port';
import { ArchitectureMapModule } from '../architecture-map/architecture-map.module';

@Module({
  imports: [PersistenceModule, EventsModule, AuditModule, SignalsModule, ArchitectureMapModule],
  controllers: [MappingPassesController],
  providers: [
    MappingPassReadService,
    MappingPassTriggerService,
    // Not exported by DiagnosisModule (where ChatReactionService's own instance lives) — this
    // feature registers its own instance of the same stateless-besides-a-Redis-client class
    // directly, rather than pulling in DiagnosisModule's much heavier import graph for one
    // shared utility (research R15/S1: reuse the PRIMITIVE, not necessarily the same runtime
    // instance — SharedRateWindow's own state is just a warn-once flag).
    SharedRateWindow,
    AwsInferenceService,
    GithubInferenceService,
    MappingPassService,
    MappingPassSweepJob,
    IntegrationConnectedListener,
    ObservationRetentionService,
    // specs/20260825-architecture-map has shipped — bound to its real
    // implementation (an adapter over that feature's own canonical schema,
    // ArchitectureMapModule.exports' PostgresArchitectureMapStore). The
    // NoopArchitectureMapWritePort this used to bind stays in the codebase as
    // a documented historical artifact (its own file/tests), no longer wired.
    { provide: ARCHITECTURE_MAP_WRITE_PORT, useClass: RealArchitectureMapWritePort },
  ],
  // MappingPassService is exported so MappingPassConsumerService (a root provider of
  // WorkerAppModule ONLY, never a provider of this module — senior design review M6) can
  // inject it; module visibility is not transitive, so the export is required at this scope
  // even though the consumer isn't declared here.
  exports: [MappingPassReadService, MappingPassTriggerService, MappingPassService],
})
export class ArchitectureModule {}
