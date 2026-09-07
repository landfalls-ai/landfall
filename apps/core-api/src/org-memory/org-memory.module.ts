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
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { VettingModule } from '../vetting/vetting.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OrgMemoryRepository } from './org-memory.repository';
import { OrgMemoryReadService } from './org-memory-read.service';
import { OrgMemoryExtractionService } from './org-memory-extraction.service';
import { OrgMemoryDowngradeService } from './org-memory-downgrade.service';
import { OrgMemoryBackfillService } from './org-memory-backfill.service';
import { OrgMemoryAdminController } from './org-memory-admin.controller';
import { OrgMemoryIncidentHistoryController, OrgMemorySummaryController } from './org-memory-summary.controller';
import { EMBEDDING_PROVIDER } from './embedding-provider.token';
import { embeddingProviderFactory } from './org-memory-embedding.provider';

@Module({
  imports: [IncidentsModule, VettingModule],
  controllers: [OrgMemoryAdminController, OrgMemoryIncidentHistoryController, OrgMemorySummaryController],
  providers: [
    OrgMemoryRepository,
    OrgMemoryReadService,
    OrgMemoryExtractionService,
    OrgMemoryDowngradeService,
    // Feature 20260904-095747 (FR-019): registered AFTER the two reactors so
    // its `onModuleInit` runs after the extraction subscriber's; it is a
    // one-pass, idempotent-by-state sweep, not a subscriber.
    OrgMemoryBackfillService,
    SessionAuthGuard,
    // 20260823-grandbo-memory-architecture (research.md R8/R9): selected per
    // LANDFALL_AGENT_PROVIDER, mirroring model.mjs's own chat-model branch.
    { provide: EMBEDDING_PROVIDER, useFactory: embeddingProviderFactory, inject: [AppConfigService] },
  ],
  // OrgMemoryReadService is the one read seam diagnosis.service.ts and
  // chat-reaction.service.ts plug into (ports.orgMemory / chat lookup), and
  // the one the MCP gateway's IncidentReader delegates to.
  // OrgMemoryRepository is ALSO exported (Grandbo epic, research.md R16/S5 —
  // was ReadService only): diagnosis.service.ts needs it directly for the
  // citation write, which is a write path the shared read seam deliberately
  // never exposes.
  exports: [OrgMemoryReadService, OrgMemoryRepository],
})
export class OrgMemoryModule {}
