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
import { EventsModule } from '@landfall/events';
import { PersistenceModule } from '@landfall/persistence';
import { AnalyticsModule } from '../analytics/analytics.module';
import { CoreApiHealthModule } from '../health/core-api-health.module';
import { DiagnosisModule } from '../diagnosis/diagnosis.module';
import { DiagnosisConsumerService } from './diagnosis-consumer.service';
import { WorkerRealtimeModule } from './worker-realtime.module';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    PersistenceModule,
    AuthModule.forRoot(),
    EventsModule,
    AnalyticsModule,
    WorkerRealtimeModule,
    // Postgres + Redis + NATS readiness — exactly this process's real
    // dependency set too, so the core-api health module is reused as-is.
    CoreApiHealthModule,
    DiagnosisModule,
  ],
  providers: [DiagnosisConsumerService],
})
export class WorkerAppModule {}
