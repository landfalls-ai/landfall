// cxi-grpc-server.module.ts — the CXI-2 gRPC driver server's own NestJS
// module (research.md R1, an Opus-review-corrected design). A second,
// separately-bootstrapped module — NOT EdgeModule, deliberately: EdgeModule
// imports (forwardRef) TriggersModule -> DiagnosisModule -> VettingModule ->
// EdgeModule, a cycle edge.module.ts's own header comment documents. Pulling
// that whole cycle into a process whose only job is to expose
// PostgresContextDriver over gRPC would be needless coupling for zero
// benefit — this module imports only what PostgresContextDriver's own
// dependency chain genuinely requires, verified by reading
// IncidentsService's real constructor (7 params) and PostgresContextDriver's
// own (4 params) rather than assumed.
//
// Five @Global modules cover every one of those dependencies:
//   AppConfigModule.forRoot() -> AppConfigService
//   PersistenceModule         -> PrismaService
//   AuthModule.forRoot()      -> OpenFgaService (already imports
//                                 AppConfigModule/PersistenceModule itself,
//                                 included here directly too for clarity)
//   EventsModule              -> OutboxService (also starts its own
//                                 OutboxRelayWorker — an accepted, named
//                                 side effect: Principle III already
//                                 requires the outbox relay to tolerate
//                                 multiple concurrent replicas, so a second
//                                 instance in this process is safe, not a
//                                 new risk)
//   AnalyticsModule           -> AnalyticsService (also starts its own
//                                 IncidentAnalyticsListener — mitigated by
//                                 not configuring analytics credentials for
//                                 this process in this feature's scope; a
//                                 real deployment's own choice is a separate,
//                                 later decision)
// MailerService and RealtimePublisher are provided directly, exactly the
// established pattern incidents.module.ts already uses for MailerService
// (see that file's own comment) — importing OnboardingModule/RealtimeModule
// back would each be a needless coupling for a leaf dependency.
//
// AdmissionGateService, named in this feature's own early planning docs by
// analogy with incidents.module.ts's provider list, turned out NOT actually
// required: neither IncidentsService nor PostgresContextDriver references
// it anywhere (verified by grep before writing this module) — so it is
// deliberately NOT provided here, a real, found-during-implementation
// correction to the plan rather than dead weight carried over from it.
import { Module } from '@nestjs/common';
import { AppConfigModule } from '@landfall/config';
import { AuthModule } from '@landfall/auth';
import { EventsModule } from '@landfall/events';
import { PersistenceModule } from '@landfall/persistence';
import { AnalyticsModule } from '../analytics/analytics.module';
import { KvModule } from '../kv/kv.module';
import { MailModule } from '../mail/mail.module';
import { IncidentsService } from '../incidents/incidents.service';
import { MailerService } from '../onboarding/mailer.service';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { PostgresContextDriver } from './postgres-context-driver';
import { ContextDriverGrpcController } from './cxi-grpc-server.controller';

@Module({
  // MailModule (global) supplies the MailTransport the directly-provided
  // MailerService below now injects (pluggable-core T015). KvModule (global)
  // supplies the shared REDIS_CLIENT PostgresContextDriver's presence hash
  // and cxi-grpc-server.main.ts's emitter binding inject (pluggable-core T045).
  imports: [
    AppConfigModule.forRoot(),
    PersistenceModule,
    AuthModule.forRoot(),
    EventsModule,
    AnalyticsModule,
    MailModule,
    KvModule,
  ],
  controllers: [ContextDriverGrpcController],
  providers: [IncidentsService, MailerService, RealtimePublisher, PostgresContextDriver],
})
export class CxiGrpcServerModule {}
