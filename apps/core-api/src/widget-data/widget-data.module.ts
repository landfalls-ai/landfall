// widget-data.module.ts — feature 046. The capability-token data endpoint the
// sandbox calls instead of holding credentials (FR-030/FR-040).
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { AuditModule } from '@landfall/observability';
import { TenantSignalsModule } from '../signals/tenant-signals.module';
import { WidgetDataController } from './widget-data.controller';
import { WidgetTokenService } from './widget-token.service';

@Module({
  imports: [TenantSignalsModule, AuditModule],
  controllers: [WidgetDataController],
  providers: [
    {
      provide: WidgetTokenService,
      // No default secret and no fallback: `WidgetTokenService` throws on an
      // empty one. A forgeable capability token is worse than no feature, so this
      // fails at startup rather than at the first render.
      useFactory: (config: AppConfigService) => new WidgetTokenService(config.widgetTokenSecret),
      inject: [AppConfigService],
    },
  ],
  exports: [WidgetTokenService],
})
export class WidgetDataModule {}
