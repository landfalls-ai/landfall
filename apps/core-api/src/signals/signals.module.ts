import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { AuditModule } from '@landfall/observability';
import { PluginRegistry, createPluginRegistry } from '@landfall/signals';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SignalsController } from './signals.controller';
import { SignalsService } from './signals.service';

/**
 * Read-only telemetry module (feature 002, US2 — RAW-data plugins). Exposes the
 * plugin-listing + invoke endpoints and the injectable {@link SignalsService},
 * both backed by the `@landfall/signals` credential-proxy / {@link PluginRegistry}.
 *
 * The {@link PluginRegistry} is built once from config via a factory (the
 * credential-proxy): the plugins it connects OWN the AWS/Datadog clients (creds
 * resolved here from {@link AppConfigService}), so no credential is ever handed
 * to a controller or caller (FR-008). Imports {@link IncidentsModule} to resolve
 * the incident's entity/context and AuditModule for the per-invocation audit
 * entry; relies on the global PersistenceModule (Prisma) and AuthModule
 * (PoliciesGuard).
 */
@Module({
  imports: [IncidentsModule, AuditModule],
  controllers: [SignalsController],
  providers: [
    SignalsService,
    SessionAuthGuard,
    {
      provide: PluginRegistry,
      useFactory: (config: AppConfigService) =>
        createPluginRegistry({
          aws: config.aws,
          datadog: config.datadog,
        }),
      inject: [AppConfigService],
    },
  ],
  // PluginRegistry is exported too (feature 032) so other tenant-scoped
  // readers (e.g. SloModule's evaluator) can reuse the same credentialed
  // registry instead of constructing a second one from config.
  exports: [SignalsService, PluginRegistry],
})
export class SignalsModule {}
