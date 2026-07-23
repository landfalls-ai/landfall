// edge.module.ts — edge-agent consolidation (feature 006). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); presence +
// activity-summary projections come from @landfall/edge-consolidation.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { EdgeController } from './edge.controller';
import { EdgeJoinController } from './edge-join.controller';
import { EdgeService } from './edge.service';
import { EdgeShareService } from './edge-share.service';

@Module({
  imports: [IncidentsModule],
  controllers: [EdgeController, EdgeJoinController],
  providers: [EdgeService, EdgeShareService, SessionAuthGuard],
  exports: [EdgeService, EdgeShareService],
})
export class EdgeModule {}
