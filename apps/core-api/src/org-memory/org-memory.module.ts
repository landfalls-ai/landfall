// org-memory.module.ts — feature 054. `PrismaService`/the `EVENT_BUS` port come from
// the `@Global` PersistenceModule/EventsModule; only IncidentsModule (timeline
// append/read) and VettingModule (the effective admission gate) are imported.
// Grandbo epic: deliberately does NOT import OnboardingModule for `MeService`
// — that closes a real cycle (OrganizationsModule -> DemoModule ->
// DiagnosisModule -> OrgMemoryModule -> OnboardingModule ->
// OrganizationsModule, caught live by the integration suite: "the module at
// index [2] of the OrgMemoryModule imports array is undefined"). Instead,
// `resolveActorDisplayName()` in `org-memory-admin.controller.ts` replicates
// just the two-branch (native vs Keycloak) `User` lookup `MeService.
// getProfile()` already does, directly against `PrismaService` (already
// injected here) — same correctness (R12), zero new module edge.
//
// pluggable-core T074 (research.md R15, contracts/plugin-contract.md §2): the
// backend is selected ONCE per process by `resolveMemoryBackend` (keyed on
// ORG_MEMORY_BACKEND) into the `MEMORY_BACKEND` pair, and `MEMORY_STORE` /
// `MEMORY_RETRIEVER` are projected off it — one resolution, so a backend whose
// two halves share state (in-memory, Zep's fold) gets one instance of each.
// Every consumer injects the tokens; `OrgMemoryRepository` is a deprecated
// facade kept for two integration suites (see its header).
import { Module } from '@nestjs/common';
import { ZepClient } from '@getzep/zep-cloud';
import { AppConfigService } from '@landfall/config';
import { AuditModule } from '@landfall/observability';
import type { EmbeddingProvider } from '@landfall/org-memory';
// specs/20260825-architecture-map (senior design review M1/M2): imported
// HERE, never the reverse — OrgMemoryReadService's @Optional() injection of
// ARCHITECTURE_RELEVANCE_PORT needs it in THIS module's own scope (module
// visibility is not transitive for injection). ArchitectureMapModule does
// NOT import this module back (it has its own private EMBEDDING_PROVIDER
// binding), so this stays one-directional — no cycle.
import { ArchitectureMapModule } from '../architecture-map/architecture-map.module';
import { ImprovementsModule } from '../improvements/improvements.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { VettingModule } from '../vetting/vetting.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OrgMemoryRepository } from './org-memory.repository';
import { OrgMemoryReadService } from './org-memory-read.service';
import { OrgMemoryExtractionService } from './org-memory-extraction.service';
import { OrgLearningService } from './org-learning.service';
import { OrgLearningController } from './org-learning.controller';
import { OrgLearningRecoverySweep } from './org-learning-recovery.sweep';
import { LearningReviewStore } from './learning-review.store';
import { MemoryEntryPresenter } from './memory-entry-presenter';
import { MemoryVaultController } from './memory-vault.controller';
import { MemoryVaultService } from './memory-vault.service';
import { MemoryProposalService } from './memory-proposal.service';
import { RelatedIncidentsService } from './related-incidents.service';
import { OrgMemoryDowngradeService } from './org-memory-downgrade.service';
import { OrgMemoryBackfillService } from './org-memory-backfill.service';
import { OrgMemoryAdminController } from './org-memory-admin.controller';
import { OrgMemoryIncidentHistoryController, OrgMemorySummaryController } from './org-memory-summary.controller';
import { EMBEDDING_PROVIDER } from './embedding-provider.token';
import { EMBEDDING_PROVIDER_INJECT, embeddingProviderFactory } from './org-memory-embedding.provider';
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';
import { MEMORY_BACKEND, MEMORY_RETRIEVER, MEMORY_STORE } from './memory.tokens';
import { PostgresMemoryRetriever } from './postgres-memory-retriever';
import { PostgresMemoryStore } from './postgres-memory-store';
import { resolveMemoryBackend, type MemoryBackend } from './resolve-memory-backend';
import { ZepMemoryRetriever } from './zep/zep-memory-retriever';
import { ZepMemoryStore } from './zep/zep-memory-store';

@Module({
  // ImprovementsModule (specs/20261002-second-brain-learning-cycle): the
  // learning pass writes each recommendation of a review as a tracked
  // improvement. One-directional: that module imports nothing from this one.
  // AuditModule (specs/20261002-second-brain-vault): the vault download writes
  // one explicit audit record. It imports only the global PersistenceModule, so
  // it adds no edge that could close a cycle.
  imports: [IncidentsModule, VettingModule, ArchitectureMapModule, ImprovementsModule, AuditModule, AiGuardrailsModule],
  controllers: [OrgMemoryAdminController, OrgMemoryIncidentHistoryController, OrgMemorySummaryController, OrgLearningController, MemoryVaultController],
  providers: [
    // The production default (today's behaviour) — always constructed: the
    // Zep backend composes the Postgres store for its citation side table.
    PostgresMemoryRetriever,
    PostgresMemoryStore,
    OrgMemoryRepository,
    {
      provide: MEMORY_BACKEND,
      useFactory: (config: AppConfigService, embeddingProvider: EmbeddingProvider, store: PostgresMemoryStore, retriever: PostgresMemoryRetriever): MemoryBackend =>
        resolveMemoryBackend(config, {
          embeddingProvider,
          postgres: { store, retriever },
          zep: (apiKey, citations) => {
            const client = new ZepClient({ apiKey });
            const zepStore = new ZepMemoryStore(client, citations);
            return { store: zepStore, retriever: new ZepMemoryRetriever(client, zepStore) };
          },
        }),
      inject: [AppConfigService, EMBEDDING_PROVIDER, PostgresMemoryStore, PostgresMemoryRetriever],
    },
    { provide: MEMORY_STORE, useFactory: (b: MemoryBackend) => b.store, inject: [MEMORY_BACKEND] },
    { provide: MEMORY_RETRIEVER, useFactory: (b: MemoryBackend) => b.retriever, inject: [MEMORY_BACKEND] },
    OrgMemoryReadService,
    // specs/20261002-second-brain-learning-cycle: what the routes return for a
    // belief (list item and "why"), the stored review of one close, and the
    // learning pass itself. Registered BEFORE the extraction reactor, which
    // is its only trigger and injects it.
    MemoryEntryPresenter,
    LearningReviewStore,
    OrgLearningService,
    // specs/20261002-second-brain-vault: the brain rendered as a vault, for
    // the Wiki view, the download and the hosted connector. Reads only.
    MemoryVaultService,
    OrgMemoryExtractionService,
    // specs/20260921-101054-war-room-chat-context (T052b): the reactor that
    // turns a `memory.proposal.decided` (from either this service's own
    // `memory.proposed` above, or a Beacon mid-run `origin: 'agent'`
    // proposal — T053) into an actual write. Registered right after the
    // extraction service that produces the proposals it reacts to.
    MemoryProposalService,
    // specs/20260921-101054-war-room-chat-context (T054, FR-029): related past
    // incidents as hypothesis cards on `agent.run.started`, and the
    // `related.judged` verdict store `postgres-memory-retriever.ts` reads to
    // boost/penalize a future ranking. Independent of the memory-proposal
    // reactors above (different event types); ordered here only by file
    // proximity to its sibling org-memory reactors.
    RelatedIncidentsService,
    OrgMemoryDowngradeService,
    // Review round 2026-10-02 (R4): a scheduled job (ScheduledJobRegistry,
    // owned by `sweeps`) that finishes learning passes which started and
    // never completed. Without it a failed pass waited for another event on
    // an incident nobody posts to any more.
    OrgLearningRecoverySweep,
    // Feature 20260904-095747 (FR-019): registered AFTER the two reactors so
    // its `onModuleInit` runs after the extraction subscriber's; it is a
    // one-pass, idempotent-by-state sweep, not a subscriber.
    OrgMemoryBackfillService,
    SessionAuthGuard,
    // 20260823-grandbo-memory-architecture (research.md R8/R9): selected per
    // LANDFALL_AGENT_PROVIDER, mirroring model.mjs's own chat-model branch.
    // specs/20261010-cost-guardrails: the guard is injected so each embedding counts against the
    // organization's daily cap and lands in the usage ledger.
    { provide: EMBEDDING_PROVIDER, useFactory: embeddingProviderFactory, inject: [...EMBEDDING_PROVIDER_INJECT] },
  ],
  // OrgMemoryReadService is the one read seam diagnosis.service.ts and
  // chat-reaction.service.ts plug into (ports.orgMemory / chat lookup), and
  // the one the MCP gateway's IncidentReader delegates to. MEMORY_STORE is
  // exported for diagnosis.service.ts's citation write (a write the shared
  // read seam deliberately never exposes); MEMORY_RETRIEVER alongside it.
  // OrgMemoryRepository stays exported only for the two integration suites
  // that still resolve it (deprecated, see its header).
  // MemoryVaultService is exported for the MCP gateway's IncidentReader, which
  // serves the same rendered vault to connected clients.
  exports: [OrgMemoryReadService, MEMORY_STORE, MEMORY_RETRIEVER, OrgMemoryRepository, MemoryVaultService, MemoryEntryPresenter],
})
export class OrgMemoryModule {}
