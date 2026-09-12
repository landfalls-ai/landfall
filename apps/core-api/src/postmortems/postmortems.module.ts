import { Module } from '@nestjs/common';
import { PostmortemsController } from './postmortems.controller';
import { PostmortemsService } from './postmortems.service';
import { PostmortemBackfillService } from './postmortem-backfill.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IncidentsModule } from '../incidents/incidents.module';

/**
 * Org-wide postmortems list (specs/20260911-153730-org-signin-dashboard,
 * research.md R5a). Imports `IncidentsModule` for `IncidentsService
 * .rebuildIncidentMetrics()`, which the backfill reuses as-is rather than
 * duplicating its fold-and-write logic.
 */
@Module({
  imports: [IncidentsModule],
  controllers: [PostmortemsController],
  providers: [PostmortemsService, PostmortemBackfillService, SessionAuthGuard],
})
export class PostmortemsModule {}
