// ingest-app.module.ts — 20260825-service-extraction-roadmap US2: root module
// of the trigger-ingest ENTRYPOINT (trigger-ingest.main.ts; plan F13).
//
// A second deployment of the EXISTING trigger pipeline (research R3): same
// TriggersModule, same guards, same body caps, same Postgres — Caddy decides
// which process serves the public webhook paths (contracts/ingest-routing.md),
// so provider-facing behavior is contractually unchanged (FR-005/FR-006) and
// rollback is a route revert. Session-authenticated trigger-admin routes also
// mount here but are never routed to this process — the same recorded
// controllers deviation as the worker.
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppConfigModule } from '@landfall/config';
import { AuthModule } from '@landfall/auth';
import { EventsModule } from '@landfall/events';
import { PersistenceModule } from '@landfall/persistence';
import { AnalyticsModule } from '../analytics/analytics.module';
import { FlagsModule } from '../flags/flags.module';
import { KvModule } from '../kv/kv.module';
import { MailModule } from '../mail/mail.module';
import { AppThrottlerGuard } from '../app-throttler.guard';
import { CoreApiHealthModule } from '../health/core-api-health.module';
import { sharedThrottlerModule } from '../rate-limit/throttler-options';
import { SelfMonitoringModule } from '../selfmon/selfmon.module';
import { TriggersModule } from '../triggers/triggers.module';
import { WorkerRealtimeModule } from '../worker/worker-realtime.module';
import { ClusterAgentProtocolModule } from '../cluster-agents/cluster-agent-protocol.module';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    PersistenceModule,
    AuthModule.forRoot(),
    EventsModule,
    AnalyticsModule,
    // Pluggable-core: MailTransport for the MailerService TriggersModule
    // reaches through IncidentsModule.
    MailModule,
    // 20260825-vendor-status-watch (epic #2029) regression fix: TriggersModule
    // transitively needs TenantSignalsModule -> VendorStatusEntitlementService,
    // which injects FlagsService. FlagsModule is @Global (see its own header:
    // "so a feature module injects FlagsService without importing this"), but
    // @Global only reaches modules bootstrapped in the SAME process — this
    // entrypoint never imported it, so this process's DI container never
    // registered it and boot failed with "Nest can't resolve dependencies of
    // the VendorStatusEntitlementService". app.module.ts and worker-app.module.ts
    // both already import it for exactly this reason; this was the one process
    // that reaches TriggersModule and was missed.
    FlagsModule,
    // Pluggable-core: the shared Redis client and the KV/lock/pub-sub ports
    // (KV_STORE); the throttler and trigger-ingest.main.ts's emitter binding
    // both take the client from here.
    KvModule,
    // Public, unauthenticated-until-guard surface: same global rate-limit
    // posture as core-api (shared Redis-backed storage, health probes exempt).
    sharedThrottlerModule(),
    // Realtime publishing half only (design-review F5): incidents this
    // process opens must reach open war rooms; the emitter is bound in
    // trigger-ingest.main.ts.
    WorkerRealtimeModule,
    // Postgres + Redis + NATS readiness — this process's real dependency set
    // (Redis via the emitter, contracts/ingest-routing.md).
    CoreApiHealthModule,
    TriggersModule,
    // The selfmon SNS intake (POST /triggers/aws-sns) rides along, tracking
    // SELFMON_ENABLED exactly as it does in core-api.
    SelfMonitoringModule.register(),
    // specs/20261003-020000-k8s-cluster-agent (S4): the cluster agent protocol, `/agents/v1/*`.
    // Caddy routes `/agents/*` here. A leaf over Persistence + Kv: it pulls in no
    // IntegrationsModule of its own.
    ClusterAgentProtocolModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class IngestAppModule {}
