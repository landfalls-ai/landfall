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
import { Module, type ExecutionContext } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule, AppConfigService } from '@landfall/config';
import { AuthModule } from '@landfall/auth';
import { EventsModule } from '@landfall/events';
import { PersistenceModule } from '@landfall/persistence';
import { AnalyticsModule } from '../analytics/analytics.module';
import { MailModule } from '../mail/mail.module';
import { AppThrottlerGuard } from '../app-throttler.guard';
import { CoreApiHealthModule } from '../health/core-api-health.module';
import { RedisThrottlerStorage } from '../rate-limit/redis-throttler-storage';
import { SelfMonitoringModule } from '../selfmon/selfmon.module';
import { TriggersModule } from '../triggers/triggers.module';
import { WorkerRealtimeModule } from '../worker/worker-realtime.module';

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
    // Public, unauthenticated-until-guard surface: same global rate-limit
    // posture as core-api (shared Redis-backed storage, health probes exempt).
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [{ name: 'default', ttl: 60000, limit: 300 }],
        storage: new RedisThrottlerStorage(config),
        skipIf: (context: ExecutionContext) => {
          if (context.getType() !== 'http') return false;
          const req = context.switchToHttp().getRequest();
          return req?.path === '/health/live' || req?.path === '/health/ready';
        },
      }),
    }),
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
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class IngestAppModule {}
