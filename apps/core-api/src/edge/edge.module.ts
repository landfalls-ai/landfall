// edge.module.ts — edge-agent consolidation (feature 006). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); presence +
// activity-summary projections come from @landfall/edge-consolidation.
import { forwardRef, Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from '@landfall/observability';
import { AppConfigService } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { TriggersModule } from '../triggers/triggers.module';
import { SignalsProxyGrantModule } from '../signals/signals-proxy-grant.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { EdgeController } from './edge.controller';
import { EdgeJoinController } from './edge-join.controller';
import { EdgeShortLinkController } from './edge-shortlink.controller';
import { EdgeService } from './edge.service';
import { EdgeShareService } from './edge-share.service';
import { EdgeShortLinkStore } from './edge-shortlink.store';
import {
  DeclaredIntentController,
  EdgeAutoAttachController,
} from './declared-intent.controller';
import { DeclaredIntentService } from './declared-intent.service';
import { DECLARED_INTENT_RESOLVER } from './declared-intent.resolver';
import { JoinBeforeCreateResolver } from './join-before-create.resolver';
import { ProvisionalSweepService } from './provisional-sweep.service';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { RoomStateService } from './room-state.port';
import { PostgresContextDriver } from './postgres-context-driver';
import { resolveContextDriver } from './resolve-context-driver';
import { CONTEXT_DRIVER } from './context-driver.token';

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
    SignalsProxyGrantModule,
  ],
  controllers: [
    EdgeController,
    EdgeJoinController,
    EdgeShortLinkController,
    DeclaredIntentController,
    EdgeAutoAttachController,
  ],
  providers: [
    EdgeService,
    EdgeShareService,
    EdgeShortLinkStore,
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
    // AdmissionGateService is provided directly here for the SAME reason
    // IncidentsModule already provides it directly (see that module's own
    // comment): VettingModule imports IncidentsModule, so importing VettingModule
    // back into EdgeModule (which ParticipantActorService already depends on
    // EdgeService for, the other direction) would be a cycle. It reads only the
    // two global modules, so a third instance resolves the identical gate (#246).
    AdmissionGateService,
    // Feature 116 (FR-011): the ONE class that touches Redis for presence and
    // composes the war-room context frame — see room-state.port.ts's own header.
    // Provided here only, never exported: room-state-exclusivity.structural.spec.ts
    // asserts nothing else in this app constructs a presence-shaped Redis client
    // (feature 117: the guard now points at postgres-context-driver.ts instead —
    // RoomStateService itself no longer touches Redis directly, see that file).
    RoomStateService,
    // Feature 117 (CXI-1, research.md R7): PostgresContextDriver is the ONE
    // in-process production implementation. Feature 118 (CXI-2, research.md
    // R10) adds the ONE deliberate, justified departure from CXI-1's own
    // "no runtime selection" stance (FR-014 there; FR-004/FR-005 here): a
    // config-read useFactory selects PostgresContextDriver (byte-identical
    // default — CONTEXT_DRIVER unset or 'postgres') or GrpcContextDriver
    // (CONTEXT_DRIVER=grpc, CXI_ENDPOINT required). PostgresContextDriver is
    // injected either way — its constructor has no side effects (a plain
    // reference store; Redis is connected lazily behind a getter) — but is
    // only ever RETURNED on the default branch. A test overrides the
    // CONTEXT_DRIVER token directly (e.g. with InMemoryContextDriver), never
    // through a production-reachable path.
    PostgresContextDriver,
    {
      provide: CONTEXT_DRIVER,
      useFactory: resolveContextDriver,
      inject: [AppConfigService, PostgresContextDriver],
    },
  ],
  exports: [EdgeService, EdgeShareService],
})
export class EdgeModule {}
