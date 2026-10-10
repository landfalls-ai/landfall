// architecture-map.module.ts — specs/20260825-architecture-map. Dual-imported
// into AppModule and WorkerAppModule (mirroring OrgMemoryModule/VoiceModule's
// own pattern exactly): the controller/store/relevance-port need to exist in
// core-api (HTTP routes, and OrgMemoryReadService's optional injection), and
// the recovery sweep needs to exist in background-worker (ScheduledJobRegistry
// gates it on BACKGROUND_ROLES 'sweeps' ownership there). The durable
// ingestion CONSUMER is deliberately NOT a provider of this module — it is
// registered as a bare root provider of WorkerAppModule only, mirroring
// DiagnosisConsumerService's own exclusive placement (research.md R21) —
// this module exports what that provider needs (PostgresArchitectureMapStore,
// ObjectStoreModule) so WorkerAppModule's own explicit import of this module
// satisfies it, per this codebase's "module visibility is not transitive"
// rule for bare root providers.
//
// Deliberately does NOT import OrgMemoryModule (avoiding the exact cycle
// OrgMemoryModule's own header warns about elsewhere): OrgMemoryReadService
// needs THIS module (for ARCHITECTURE_RELEVANCE_PORT), so the dependency is
// one-directional — OrgMemoryModule imports ArchitectureMapModule, never the
// reverse. This module gets its OWN private EMBEDDING_PROVIDER binding
// (embeddingProviderFactory is a plain function, not a Nest module) rather
// than reaching into OrgMemoryModule's, which is exactly what would recreate
// the cycle.
import { Module } from '@nestjs/common';
import { ARCHITECTURE_MAP_STORE, ARCHITECTURE_MAP_WRITE_PORT, ARCHITECTURE_RELEVANCE_PORT } from '@landfall/architecture-map';
import { ObjectStoreModule } from '../object-store/object-store.module';
import { EMBEDDING_PROVIDER } from '../org-memory/embedding-provider.token';
import { EMBEDDING_PROVIDER_INJECT, embeddingProviderFactory } from '../org-memory/org-memory-embedding.provider';
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';
import { ArchitectureMapController } from './architecture-map.controller';
import { ArchitectureMapService } from './architecture-map.service';
import { ArchitectureIngestRecoverySweep } from './architecture-ingest-recovery-sweep';
import { PostgresArchitectureMapStore } from './postgres-architecture-map-store';
import { PostgresArchitectureMapWritePort } from './postgres-architecture-map-write-port';
import { PostgresArchitectureRelevance } from './postgres-architecture-relevance';

@Module({
  imports: [ObjectStoreModule, AiGuardrailsModule],
  controllers: [ArchitectureMapController],
  providers: [
    PostgresArchitectureMapStore,
    PostgresArchitectureRelevance,
    PostgresArchitectureMapWritePort,
    ArchitectureMapService,
    ArchitectureIngestRecoverySweep,
    { provide: ARCHITECTURE_MAP_STORE, useExisting: PostgresArchitectureMapStore },
    { provide: ARCHITECTURE_RELEVANCE_PORT, useExisting: PostgresArchitectureRelevance },
    { provide: ARCHITECTURE_MAP_WRITE_PORT, useExisting: PostgresArchitectureMapWritePort },
    // specs/20261010-cost-guardrails: the guard is injected so each embedding counts against the
    // organization's daily cap and lands in the usage ledger.
    { provide: EMBEDDING_PROVIDER, useFactory: embeddingProviderFactory, inject: [...EMBEDDING_PROVIDER_INJECT] },
  ],
  exports: [
    ObjectStoreModule,
    PostgresArchitectureMapStore,
    ARCHITECTURE_MAP_STORE,
    ARCHITECTURE_RELEVANCE_PORT,
    ARCHITECTURE_MAP_WRITE_PORT,
    // specs/20260825-vendor-status-watch: VendorStatusPollJob needs
    // `ArchitectureMapService.listExternalDependencies` — exported so a module importing
    // ArchitectureMapModule for that one read doesn't need the store token directly too.
    ArchitectureMapService,
  ],
})
export class ArchitectureMapModule {}
