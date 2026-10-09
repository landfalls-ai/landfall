// marketplace.module.ts, 20260906-204144-data-source-sdk (US5, T065): the data source
// marketplace surface. Imports `IntegrationsModule` for the provider registry and the
// config store (connection counts), `SourceInstallModule` for the install state (its own
// leaf module so the enforcement points can import it without a cycle through this one),
// and `AuditModule` for the semantic install/uninstall rows.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsModule } from '../integrations/integrations.module';
import { MarketplaceController } from './marketplace.controller';
import { MarketplaceService } from './marketplace.service';
import { SourceInstallModule } from './source-install.module';

@Module({
  imports: [IntegrationsModule, SourceInstallModule, AuditModule],
  controllers: [MarketplaceController],
  providers: [MarketplaceService, SessionAuthGuard],
  exports: [MarketplaceService],
})
export class MarketplaceModule {}
