// gateway-app.module.ts — 20260825-service-extraction-roadmap US3: root
// module of the realtime-gateway ENTRYPOINT (realtime-gateway.main.ts; plan
// F13). Hosts RealtimeGateway + its own in-process publisher binding; wire
// contract to the SPA is unchanged (contracts/realtime-emitter.md).
//
// The DI graph is heavier than "gateway + adapter" on purpose (design-review
// F8): the gateway's handshake does org-pin/membership checks and its
// subscribe/resync paths build snapshots and replay from the timeline, so
// IncidentsModule (and therefore Postgres, the events lib, analytics) is a
// real dependency; readiness gates Postgres + Redis via GatewayHealthModule
// (deliberately NOT NATS — see that module's header; PR #2008 review).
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
import { GatewayHealthModule } from './gateway-health.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { RedisThrottlerStorage } from '../rate-limit/redis-throttler-storage';
import { WorkerRealtimeModule } from '../worker/worker-realtime.module';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeVettingFilter } from './realtime-vetting.filter';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    PersistenceModule,
    AuthModule.forRoot(),
    EventsModule,
    AnalyticsModule,
    // Pluggable-core: MailTransport for IncidentsModule's MailerService.
    MailModule,
    // Parity with core-api's posture on the same WS handlers: the global
    // guard is WS-aware (AppThrottlerGuard) and the storage is the shared
    // Redis so budgets stay consistent across processes.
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
    GatewayHealthModule,
    // Global publisher-only module (shared with the worker + ingest
    // entrypoints): IncidentsService injects RealtimePublisher without a
    // module import, so it must be @Global in THIS app too. The gateway binds
    // its live namespace server into it on init, exactly as core-api's local
    // mode does, so appends made by this process broadcast in-process.
    WorkerRealtimeModule,
    IncidentsModule,
  ],
  // ⚠️ THE GATEWAY'S PROVIDER LIST MUST TRACK `RealtimeModule.register()`'s
  // (Landfall Edge T033). This module declares RealtimeGateway DIRECTLY and
  // never imports RealtimeModule, so it is a THIRD consumer of the gateway that
  // the T033 edit — which touched only the other two — left behind: the
  // standalone realtime-gateway process could not resolve
  // `RealtimeVettingFilter` at index [4] and failed to boot.
  //
  // Provided here for the SAME reason `realtime.module.ts` provides it in BOTH
  // its local and remote branches: the filter is what stops quarantined and
  // non-admitted content reaching an edge subscriber, the publisher FAILS
  // CLOSED without it (edge sockets on this process would receive no pushed
  // events at all), and a security property that holds in one deployment
  // topology and not another is not a security property. `AdmissionGateService`
  // rides along for the same stated reason it does there — it needs only the
  // two global modules (config + Prisma), which is why it was split out of
  // `AdmissionService`, so providing it directly costs no module cycle;
  // `IncidentsService` and `RealtimePublisher` the filter also needs are
  // already in this graph (IncidentsModule / the @Global WorkerRealtimeModule,
  // whose publisher instance is the very one this gateway binds its server
  // into).
  providers: [
    RealtimeGateway,
    RealtimeVettingFilter,
    AdmissionGateService,
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
  ],
})
export class GatewayAppModule {}
