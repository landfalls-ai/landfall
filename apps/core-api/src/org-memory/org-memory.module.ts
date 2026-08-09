// org-memory.module.ts — feature 054. `PrismaService`/`NatsEventBus` come from
// the `@Global` PersistenceModule/EventsModule; only IncidentsModule (timeline
// append/read) and VettingModule (the effective admission gate) are imported.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { VettingModule } from '../vetting/vetting.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OrgMemoryRepository } from './org-memory.repository';
import { OrgMemoryReadService } from './org-memory-read.service';
import { OrgMemoryExtractionService } from './org-memory-extraction.service';
import { OrgMemoryDowngradeService } from './org-memory-downgrade.service';
import { OrgMemoryAdminController } from './org-memory-admin.controller';
import { OrgMemoryIncidentHistoryController, OrgMemorySummaryController } from './org-memory-summary.controller';

@Module({
  imports: [IncidentsModule, VettingModule],
  controllers: [OrgMemoryAdminController, OrgMemoryIncidentHistoryController, OrgMemorySummaryController],
  providers: [
    OrgMemoryRepository,
    OrgMemoryReadService,
    OrgMemoryExtractionService,
    OrgMemoryDowngradeService,
    SessionAuthGuard,
  ],
  // OrgMemoryReadService is the one read seam diagnosis.service.ts and
  // chat-reaction.service.ts plug into (ports.orgMemory / chat lookup), and
  // the one the MCP gateway's IncidentReader delegates to.
  exports: [OrgMemoryReadService],
})
export class OrgMemoryModule {}
