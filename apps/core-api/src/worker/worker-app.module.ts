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
import { Module, type ExecutionContext } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule, AppConfigService } from '@landfall/config';
import { AuthModule } from '@landfall/auth';
import { EventsModule } from '@landfall/events';
import { PersistenceModule } from '@landfall/persistence';
import { RedisThrottlerStorage } from '../rate-limit/redis-throttler-storage';
import { AnalyticsModule } from '../analytics/analytics.module';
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
import { DiagnosisConsumerService } from './diagnosis-consumer.service';
import { WorkerRealtimeModule } from './worker-realtime.module';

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
    // @nestjs/throttler is @Global but must still be REGISTERED once per app:
    // EdgeModule's SessionThrottlerGuard injects THROTTLER:MODULE_OPTIONS.
    // Same registration as app.module.ts (shared Redis-backed storage); no
    // APP_GUARD here — nothing public is served, decorated guards still work.
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [{ name: 'default', ttl: 60000, limit: 300 }],
        storage: new RedisThrottlerStorage(config),
        // PR #2008 review (non-blocking): the same probe exemption every other
        // app carries — a probe source must never share its budget with real
        // traffic, on this listener as on any.
        skipIf: (context: ExecutionContext) => {
          if (context.getType() !== 'http') return false;
          const req = context.switchToHttp().getRequest();
          return req?.path === '/health/live' || req?.path === '/health/ready';
        },
      }),
    }),
    WorkerRealtimeModule,
    // Postgres + Redis + NATS readiness — exactly this process's real
    // dependency set too, so the core-api health module is reused as-is.
    CoreApiHealthModule,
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
  ],
  providers: [DiagnosisConsumerService],
})
export class WorkerAppModule {}
