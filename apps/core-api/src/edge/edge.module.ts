// edge.module.ts — edge-agent consolidation (feature 006). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); presence +
// activity-summary projections come from @landfall/edge-consolidation.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { EdgeController } from './edge.controller';
import { EdgeJoinController } from './edge-join.controller';
import { EdgeService } from './edge.service';
import { EdgeShareService } from './edge-share.service';
import {
  DeclaredIntentController,
  EdgeAutoAttachController,
} from './declared-intent.controller';
import { DeclaredIntentService } from './declared-intent.service';
import {
  DECLARED_INTENT_RESOLVER,
  NoopDeclaredIntentResolver,
} from './declared-intent.resolver';

@Module({
  imports: [IncidentsModule, AuditModule],
  controllers: [
    EdgeController,
    EdgeJoinController,
    DeclaredIntentController,
    EdgeAutoAttachController,
  ],
  providers: [
    EdgeService,
    EdgeShareService,
    SessionAuthGuard,
    DeclaredIntentService,
    // Story #192, task #231: the resolver seam. #235 replaces `useClass` here
    // with the join-before-create implementation; nothing else moves.
    { provide: DECLARED_INTENT_RESOLVER, useClass: NoopDeclaredIntentResolver },
  ],
  exports: [EdgeService, EdgeShareService],
})
export class EdgeModule {}
