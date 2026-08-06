// edge.module.ts — edge-agent consolidation (feature 006). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); presence +
// activity-summary projections come from @landfall/edge-consolidation.
import { forwardRef, Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { TriggersModule } from '../triggers/triggers.module';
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
import { DECLARED_INTENT_RESOLVER } from './declared-intent.resolver';
import { JoinBeforeCreateResolver } from './join-before-create.resolver';
import { ProvisionalSweepService } from './provisional-sweep.service';

@Module({
  // `forwardRef` on TriggersModule: EdgeModule → TriggersModule closes a
  // module cycle that is INDIRECT and therefore easy to miss —
  //   EdgeModule → TriggersModule → DiagnosisModule → VettingModule → EdgeModule
  // — so at decoration time one of the four is always still `undefined`.
  // Without this, `TriggersModule.imports[2]` (DiagnosisModule) evaluates to
  // undefined and the ENTIRE app graph fails to compile. Unit tests never build
  // the graph, so only the integration suite catches it.
  imports: [
    IncidentsModule,
    forwardRef(() => TriggersModule),
    AuditModule,
    ScheduleModule.forRoot(),
  ],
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
    // Story #192, task #235: the seam #231 left, now filled. This is the ONLY
    // line that changed to give declared intents a decision — exactly as that
    // ticket predicted. `NoopDeclaredIntentResolver` is deliberately left in
    // `declared-intent.resolver.ts` rather than deleted: it is the documented
    // one-line rollback if the matching turns out to produce junk in the field.
    JoinBeforeCreateResolver,
    { provide: DECLARED_INTENT_RESOLVER, useExisting: JoinBeforeCreateResolver },
    ProvisionalSweepService,
  ],
  exports: [EdgeService, EdgeShareService],
})
export class EdgeModule {}
