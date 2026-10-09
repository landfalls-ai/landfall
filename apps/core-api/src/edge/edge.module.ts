// edge.module.ts — edge-agent consolidation (feature 006). Event-sourced on the
// incident timeline (imports IncidentsModule for IncidentsService); presence +
// activity-summary projections come from @landfall/edge-consolidation.
import { forwardRef, Module } from '@nestjs/common';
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
import { JoinedHumansService } from './joined-humans.service';
import { LineClaimsService } from './line-claims.service';
import { ProposalsService } from './proposals.service';
import { EdgeRoutingService } from './edge-routing.service';
import { GuardrailConfigService } from './guardrail-config.service';
import { GuardrailDecisionsController } from './guardrail-decisions.controller';
import { GuardrailDecisionsService } from './guardrail-decisions.service';
import { ProvisionalSweepService } from './provisional-sweep.service';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { ParticipantActorService } from '../vetting/participant-actor.service';
import { RoomStateService } from './room-state.port';
import { PostgresContextDriver } from './postgres-context-driver';
import { resolveContextDriver } from './resolve-context-driver';
import { CONTEXT_DRIVER } from './context-driver.token';
import { EdgeStagingService } from './edge-staging.service';
import { ContextPullService } from './context-pull.service';
// specs/20260921-101054-war-room-chat-context (FR-025, R9): RoomStateService
// passes the org's current instructions document into the frame. The module
// depends on Audit/Prisma/Config only, so it adds no edge to the cycle above.
import { InstructionsModule } from '../instructions/instructions.module';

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
    SignalsProxyGrantModule,
    InstructionsModule,
  ],
  controllers: [
    EdgeController,
    EdgeJoinController,
    EdgeShortLinkController,
    DeclaredIntentController,
    EdgeAutoAttachController,
    // Landfall Edge T162 (US6): the guardrail-decision record and the rule-set
    // distribution read. A SEPARATE controller rather than more routes on
    // `EdgeController`, for the reason T163 names — it is the one edge surface
    // that carries `SessionThrottlerGuard`, because a per-tool-call decision
    // stream is a higher-volume version of the exact failure that guard was
    // built for (#233's misconfigured local matcher firing on every command).
    // Adding the guard to `EdgeController` would ration heartbeats and
    // contributions along with it.
    GuardrailDecisionsController,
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
    // Landfall Edge T038: the authoritative currently-joined-HUMANS roster.
    // Provided here because it is a read over IncidentsService, which this
    // module already imports, and because FR-030's denominator and T220's
    // claim auto-release must consume the SAME instance's single liveness
    // signal -- two providers would be two rosters that can disagree.
    JoinedHumansService,
    // Landfall Edge T051/T052/T220: exclusive ownership of a line of
    // investigation. It consumes `JoinedHumansService`'s SINGLE lease-expiry
    // transition for T220's auto-release, so it must resolve the same instance
    // as FR-030's quorum denominator — which is exactly why both are provided
    // here and not in two places.
    LineClaimsService,
    // Landfall Edge T105 (US4): the Proposal write surface and its DERIVED
    // verdict. Provided here rather than in VettingModule even though the
    // decision RULE lives in `libs/vetting`, for the same reason
    // LineClaimsService is: it reads FR-030's denominator off the one
    // JoinedHumansService instance provided above, and a second roster is a
    // second answer to "how many humans are in this room", which is a majority
    // computed against a number nobody can reproduce.
    ProposalsService,
    // Landfall Edge T088: the relevance router's SERVICE half. A sibling of
    // RoomStateService and deliberately NOT behind the ContextDriver port —
    // room-state.port.ts:69-70 is binding that ranking/policy stays in core-api.
    // It resolves the same JoinedHumansService instance as the quorum
    // denominator and T220's claim release, for the same reason those two are
    // provided here: one roster, one liveness threshold.
    EdgeRoutingService,
    // Landfall Edge T159/T161/T164/T165 (US6). `GuardrailConfigService` is the
    // tenant's rule set (default-OFF, 404-not-403 when off);
    // `GuardrailDecisionsService` writes the hash-chained audit entry and the
    // best-effort room-visible mirror. Provided here rather than in a module of
    // their own because both read `IncidentsService`, which this module already
    // imports, and because the decision route sits on this module's own guard
    // stack.
    GuardrailConfigService,
    GuardrailDecisionsService,
    // Provided directly for the SAME reason AdmissionGateService is (below):
    // ParticipantActorService lives in VettingModule, and VettingModule already
    // depends on EdgeService — importing it back here would close a module
    // cycle. It is stateless and reads only EdgeService plus the GLOBAL
    // PrismaService, so a second instance resolves identical answers. What it
    // must NOT become is a second COPY of the resolution logic: #249 is the
    // record of what happens when a surface resolves "who is speaking" on its
    // own, and this line exists precisely so `edge.controller.ts`'s line-claim
    // routes do not.
    ParticipantActorService,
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
    // Main-Context Governance (FR-014): records that an AGENT received a
    // changed main context, through the SAME injected CONTEXT_DRIVER every
    // edge write uses (its idempotency table is what makes a pull exactly-once
    // per transition under concurrent reads). Provided here, and only here,
    // because the driver token is provided here; `IncidentsController`'s
    // events route reaches it through `ModuleRef` rather than a module import,
    // since IncidentsModule ← EdgeModule is already the direction of that edge.
    ContextPullService,
    EdgeStagingService,
    {
      provide: CONTEXT_DRIVER,
      useFactory: resolveContextDriver,
      inject: [AppConfigService, PostgresContextDriver],
    },
  ],
  exports: [EdgeService, EdgeShareService, JoinedHumansService, LineClaimsService, ProposalsService, EdgeRoutingService],
})
export class EdgeModule {}
