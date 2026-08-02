import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { PluginRegistry } from '@landfall/signals';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SignalsController } from './signals.controller';
import { SignalsService } from './signals.service';
import { TenantPluginRegistry } from './tenant-plugin-registry';
import { TenantSignalsModule } from './tenant-signals.module';

/**
 * Read-only telemetry module (feature 002, US2 — RAW-data plugins). Exposes the
 * plugin-listing + invoke endpoints and the injectable {@link SignalsService},
 * both backed by the `@landfall/signals` credential-proxy / {@link PluginRegistry}.
 *
 * Feature 046: the {@link PluginRegistry} is NO LONGER built here from
 * `AppConfigService`. This module used to construct one module-scope singleton
 * from process-wide AWS/Datadog credentials — which meant every organization read
 * the same AWS account. It now imports {@link TenantSignalsModule}, whose binding
 * resolves the calling ORGANIZATION's own stored connection at invoke time. No
 * credential is ever handed to a controller or caller (FR-008), and no credential
 * comes from the process environment (FR-028).
 *
 * Imports {@link IncidentsModule} to resolve the incident's entity/context and
 * AuditModule for the per-invocation audit entry; relies on the global
 * PersistenceModule (Prisma) and AuthModule (PoliciesGuard).
 */
@Module({
  imports: [IncidentsModule, AuditModule, TenantSignalsModule],
  controllers: [SignalsController],
  providers: [SignalsService, SessionAuthGuard],
  // PluginRegistry is re-exported (feature 032) so other tenant-scoped readers
  // (e.g. SloModule's evaluator) reuse the one per-tenant binding instead of
  // constructing a second registry from config — which is the duplication this
  // feature exists to remove.
  exports: [SignalsService, PluginRegistry, TenantPluginRegistry, TenantSignalsModule],
})
export class SignalsModule {}
