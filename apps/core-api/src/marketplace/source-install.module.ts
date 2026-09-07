// source-install.module.ts, 20260906-204144-data-source-sdk (US5, T066).
//
// Deliberately its own leaf module, the `signals-proxy-grant.module.ts` precedent:
// `SourceInstallService` is consulted from `IntegrationsModule` (wizard listing and
// `configure`), `TenantSignalsModule` (the credential resolver) and `TriggersModule` (the
// remote trigger door), while `MarketplaceModule` itself imports `IntegrationsModule` for
// the provider registry. Folding the service into `MarketplaceModule` would close
// IntegrationsModule → MarketplaceModule → IntegrationsModule. The service depends on
// nothing but the global `PrismaService`, so every side can import this module with zero
// cycle risk.
import { Module } from '@nestjs/common';
import { SourceInstallService } from './source-install.service';

@Module({
  providers: [SourceInstallService],
  exports: [SourceInstallService],
})
export class SourceInstallModule {}
