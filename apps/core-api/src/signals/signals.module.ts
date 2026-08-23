import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SignalsController } from './signals.controller';
import { SignalsService } from './signals.service';
import { TenantSignalsModule } from './tenant-signals.module';
import { SignalsProxyGrantModule } from './signals-proxy-grant.module';
import { IncidentResolveRevocationListener } from './incident-resolve-revocation.listener';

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
  imports: [IncidentsModule, AuditModule, TenantSignalsModule, SignalsProxyGrantModule],
  controllers: [SignalsController],
  providers: [SignalsService, SessionAuthGuard, IncidentResolveRevocationListener],
  // Consumers still get `PluginRegistry` (feature 032 — SloModule's evaluator and
  // DashboardsModule reuse the one per-tenant binding rather than constructing a
  // second registry from config), but they get it by re-exporting the MODULE that
  // provides it, not by naming the token here.
  //
  // Naming it here is what broke the 2026-08-02 deploy. Since feature 046 the
  // registry is provided by TenantSignalsModule, not by this module, and Nest
  // refuses to export a provider a module does not own:
  //   "Nest cannot export a provider/module that is not a part of the currently
  //    processed module (SignalsModule)"
  // core-api crash-looped and the API served 502 until this was corrected.
  //
  // Nothing in typecheck or the unit suite could have caught it — the DI graph is
  // only assembled at bootstrap. `module-exports.spec.ts` now asserts this class of
  // mistake statically; see its header.
  exports: [SignalsService, TenantSignalsModule],
})
export class SignalsModule {}
