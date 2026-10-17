// worker-app.module.ts — 20260825-service-extraction-roadmap: root module of
// the background-worker ENTRYPOINT (worker.main.ts; plan.md F13 — an
// additional entrypoint of the core-api project, the cxi-grpc-server shape,
// not a separate Nx app, because the modules it hosts live in this app's
// source tree).
//
// AppConfigModule.forRoot() is FIRST in imports — the validate-flag ordering
// invariant every entrypoint in this codebase honors. The global set mirrors
// what AppModule provides to the same feature modules: Persistence, Auth,
// Events (bus + outbox + relay worker), Analytics. WorkerRealtimeModule
// stands in for the @Global RealtimeModule (publisher only, no gateway — F5).
//
// DiagnosisModule brings the investigation graph (incidents, dashboards,
// signals, vetting, org-memory) — including their CONTROLLERS, which mount on
// this process's unrouted listener. That is the recorded Complexity-Tracking
// deviation: no public route reaches this process (only /health/* is
// consumed), the same guards protect every route, and stripping controllers
// would mean dynamic-module rewrites across the graph for zero user-visible
// gain. US4 adds the sweep-owning modules here (tasks T019).
import { Module } from '@nestjs/common';
import { AppConfigModule } from '@landfall/config';
import { AuthModule } from '@landfall/auth';
import { AuditModule } from '@landfall/observability';
import { EventsModule } from '@landfall/events';
import { PersistenceModule } from '@landfall/persistence';
import { sharedThrottlerModule } from '../rate-limit/throttler-options';
import { AnalyticsModule } from '../analytics/analytics.module';
import { KvModule } from '../kv/kv.module';
import { ScheduledJobsModule } from '../jobs/scheduled-jobs.module';
import { MailModule } from '../mail/mail.module';
import { CoreApiHealthModule } from '../health/core-api-health.module';
import { DiagnosisModule } from '../diagnosis/diagnosis.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { EdgeModule } from '../edge/edge.module';
import { McpGatewayModule } from '../mcp-gateway/mcp-gateway.module';
import { OnCallModule } from '../oncall/oncall.module';
import { SelfMonitoringModule } from '../selfmon/selfmon.module';
import { SloModule } from '../slo/slo.module';
import { TenantIdpModule } from '../tenant-idp/tenant-idp.module';
import { VoiceModule } from '../voice/voice.module';
import { ArchitectureMapModule } from '../architecture-map/architecture-map.module';
import { VendorStatusModule } from '../vendor-status/vendor-status.module';
import { HeartbeatSweepModule } from '../heartbeat-sweep/heartbeat-sweep.module';
// specs/20261003-020000-k8s-cluster-agent (S5): the cluster agent liveness sweep (`sweeps`).
import { ClusterAgentsModule } from '../cluster-agents/cluster-agents.module';
import { PracticeModule } from '../practice/practice.module';
import { BuzzModule } from '../buzz/buzz.module';
import { PostmortemsModule } from '../postmortems/postmortems.module';
import { FollowUpsModule } from '../follow-ups/follow-ups.module';
// specs/20260825-vendor-status-watch: @Global, but a global module still needs to be loaded
// SOMEWHERE in this process's own module graph to be visible here — app.module.ts's own
// inclusion does not reach background-worker's separate root module.
import { FlagsModule } from '../flags/flags.module';
import { ArchitectureIngestConsumerService } from '../architecture-map/architecture-ingest-consumer.service';
// specs/20261010-cost-guardrails: ArchitectureIngestConsumerService is a ROOT provider of this module,
// and a module's exports are not transitive, so the guard has to be imported here directly even though
// DiagnosisModule and ArchitectureMapModule import it too.
import { AiGuardrailsModule } from '../ai-guardrails/ai-guardrails.module';
import { DiagnosisConsumerService } from './diagnosis-consumer.service';
import { WorkerRealtimeModule } from './worker-realtime.module';
import { ArchitectureModule } from '../architecture/architecture.module';
import { MappingPassConsumerService } from './mapping-pass.consumer';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    PersistenceModule,
    AuthModule.forRoot(),
    EventsModule,
    AnalyticsModule,
    // Pluggable-core: MailTransport for the MailerService IncidentsModule
    // and the reactors provide.
    MailModule,
    // 20260825-architecture-auto-mapping: MappingPassService/ObservationRetentionService need
    // AuditService here (research R10/S3) — not previously imported into this root module
    // since nothing else registered here injected it directly.
    AuditModule,
    // Pluggable-core: the shared Redis client and the KV/lock/pub-sub ports
    // (KV_STORE); the throttler and the emitter binding in worker.main.ts
    // both take the client from here.
    KvModule,
    // pluggable-core US2: the ONE scheduler owner; mounted here and in the
    // worker root only (never ingest / realtime-gateway).
    ScheduledJobsModule,
    // @nestjs/throttler is @Global but must still be REGISTERED once per app:
    // EdgeModule's SessionThrottlerGuard injects THROTTLER:MODULE_OPTIONS.
    // Same registration as app.module.ts (shared Redis-backed storage, the
    // PR #2008 probe exemption); no APP_GUARD here — nothing public is served,
    // decorated guards still work.
    sharedThrottlerModule(),
    WorkerRealtimeModule,
    // Postgres + Redis + NATS readiness — exactly this process's real
    // dependency set too, so the core-api health module is reused as-is.
    CoreApiHealthModule,
    AiGuardrailsModule,
    DiagnosisModule,
    // DiagnosisConsumerService (a ROOT provider here) injects IncidentsService
    // for its already-satisfied idempotency check — module visibility is not
    // transitive, so the export must be imported at THIS scope too.
    IncidentsModule,
    // US4 (T019): the sweep-owning modules, so the `sweeps` role has its nine
    // @Cron services in-process. The register() pair track the environment's
    // own flags (design-review F7): where MCP_GATEWAY_ENABLED/SELFMON_ENABLED
    // are off, those sweeps don't exist anywhere — exactly today's behavior.
    // EdgeModule additionally drags the documented Triggers↔Diagnosis↔Vetting
    // forwardRef cycle in; accepted under the same controllers deviation.
    VoiceModule,
    SloModule,
    OnCallModule,
    EdgeModule,
    TenantIdpModule.register(),
    SelfMonitoringModule.register(),
    McpGatewayModule.register(),
    // 20260825-architecture-auto-mapping: dual-imported here AND in app.module.ts
    // (VoiceModule/OrgMemoryModule's own precedent, mapping-pass-lifecycle.md's "Process
    // boundary") — the scheduled sweep job and the connection-changed reactor listener only
    // ever ACT here (runsBackgroundRole gates), even though the module is loaded in both.
    ArchitectureModule,
    // specs/20260825-architecture-map (research.md R21/S2): ArchitectureIngestConsumerService
    // (a ROOT provider here, mirroring DiagnosisConsumerService's own placement) injects
    // PostgresArchitectureMapStore/ObjectStore — module visibility is not transitive, so the
    // export must be imported at THIS scope too, exactly like IncidentsModule above.
    ArchitectureMapModule,
    // specs/20260825-vendor-status-watch (epic #2029): `VendorStatusPollJob` (`ownedBy: 'sweeps'`)
    // needs to exist here for the `sweeps` role to run it — same dual-import pattern as
    // ArchitectureMapModule immediately above, TriggersModule imported by VendorStatusModule
    // itself (module visibility is not transitive) rather than relied on transitively.
    VendorStatusModule,
    // specs/067-heartbeat-sweep (epic #199, story #226): `HeartbeatSweepJob` (`ownedBy: 'sweeps'`)
    // needs to exist here for the `sweeps` role to run it — same dual-import pattern as
    // VendorStatusModule immediately above.
    HeartbeatSweepModule,
    // specs/20261003-020000-k8s-cluster-agent (S5): marks a silent cluster agent Unreachable
    // and tells admins once. Its routes mount here too (the recorded controllers deviation).
    ClusterAgentsModule,
    // Demo sandbox (specs/20261002-124029-practice-rooms): `PracticeTickJob`
    // (`ownedBy: 'sweeps'`) advances every demo run's simulation and ends abandoned
    // ones. It needs to exist here for the `sweeps` role to run it: same dual-import
    // pattern as HeartbeatSweepModule immediately above.
    PracticeModule,
    // The Buzz delivery sweep (`ownedBy: 'sweeps'`), reactor and canvas mirror
    // ('reactors'), and the postmortem backfill ('reactors') only act in the
    // process holding those roles. Before these were imported here they ran
    // nowhere once core-api moved to BACKGROUND_ROLES=none;
    // worker-app-module-graph.spec.ts now fails if a role-gated service is
    // missing from this graph.
    BuzzModule,
    PostmortemsModule,
    // specs/20261017-120818-jira-follow-ups: `FollowUpJiraSyncJob` (`ownedBy: 'sweeps'`)
    // needs to exist here for the `sweeps` role to run it, the VendorStatusModule pattern.
    FollowUpsModule,
    FlagsModule,
  ],
  providers: [
    DiagnosisConsumerService,
    // 20260825-architecture-auto-mapping (senior design review M6, research R16):
    // MappingPassConsumerService is a genuine durable-queue consumer, not a ScheduledJob or an
    // ephemeral reactor — registered as a root provider HERE ONLY, mirroring
    // DiagnosisConsumerService's own placement exactly, never dual-imported via
    // ArchitectureModule.
    MappingPassConsumerService,
    // specs/20260825-architecture-map: same placement rationale, for ingestion instead of
    // mapping passes.
    ArchitectureIngestConsumerService,
  ],
})
export class WorkerAppModule {}
