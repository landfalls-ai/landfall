// vendor-status.module.ts — specs/20260825-vendor-status-watch (epic #2029).
//
// Dual-imported into `AppModule` (core-api — the HTTP controller) and `WorkerAppModule`
// (background-worker — `VendorStatusPollJob`'s `ScheduledJobRegistry` registration is gated on
// `BACKGROUND_ROLES` including `sweeps`, same pattern `ArchitectureMapModule` uses), mirroring
// that module's own header rationale. `TriggersModule` is imported directly here (not relied on
// transitively via whatever else happens to import it) since both the controller's `declare()`
// path and the poll job call `TriggersService.ingestVendorStatus` — module visibility is not
// transitive in this codebase.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { TriggersModule } from '../triggers/triggers.module';
import { ArchitectureMapModule } from '../architecture-map/architecture-map.module';
// module visibility is not transitive in this codebase: TriggersModule imports
// IntegrationsModule for its OWN CONFIG_STORE need (PagerDuty's webhook secret) but does not
// re-export it, so VendorStatusService's own CONFIG_STORE injection (the `integration_configs`
// provisioning side effect, S2) needs this imported here directly too.
import { IntegrationsModule } from '../integrations/integrations.module';
import { VendorStatusController } from './vendor-status.controller';
import { VendorStatusService } from './vendor-status.service';
import { VendorStatusPollJob } from './vendor-status-poll.job';
import { VendorStatusReadStoreService } from './vendor-status-read-store.service';
import { VendorStatusEntitlementService } from './vendor-status-entitlement.service';
import { StatuspageIoAdapter } from './statuspage-io-adapter';

@Module({
  imports: [TriggersModule, ArchitectureMapModule, IntegrationsModule, AuditModule],
  controllers: [VendorStatusController],
  providers: [
    VendorStatusService,
    VendorStatusPollJob,
    VendorStatusReadStoreService,
    VendorStatusEntitlementService,
    StatuspageIoAdapter,
  ],
})
export class VendorStatusModule {}
