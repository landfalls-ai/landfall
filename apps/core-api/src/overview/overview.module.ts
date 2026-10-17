// OverviewModule: the org home page's single read. Imports the modules that own
// the four reads it composes; adds no provider of its own beyond the assembler.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { ImprovementsModule } from '../improvements/improvements.module';
import { OrgMemoryModule } from '../org-memory/org-memory.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OverviewController } from './overview.controller';
import { OverviewService } from './overview.service';

@Module({
  imports: [IncidentsModule, ImprovementsModule, OrgMemoryModule],
  controllers: [OverviewController],
  providers: [OverviewService, SessionAuthGuard],
})
export class OverviewModule {}
