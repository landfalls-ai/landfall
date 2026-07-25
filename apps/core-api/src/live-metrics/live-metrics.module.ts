// live-metrics.module.ts — feature 022. Live, widget-ready LocalStack telemetry
// for the war-room canvas. Reuses the read-only signals plugin registry.
import { Module } from '@nestjs/common';
import { SignalsModule } from '../signals/signals.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { LiveMetricsController } from './live-metrics.controller';
import { LiveMetricsService } from './live-metrics.service';

@Module({
  imports: [SignalsModule],
  controllers: [LiveMetricsController],
  providers: [LiveMetricsService, SessionAuthGuard],
})
export class LiveMetricsModule {}
