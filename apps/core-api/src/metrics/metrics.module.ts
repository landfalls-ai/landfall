import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MetricsController } from './metrics.controller';

/**
 * Org dashboard metrics module (feature 019b). A thin read-only surface over the
 * incident event backbone: exposes the MTTR/MTTA + incident-aggregate rollup
 * computed by @landfall/org-metrics. Reuses IncidentsService (exported by
 * IncidentsModule); adds no new store or write path.
 */
@Module({
  imports: [IncidentsModule],
  controllers: [MetricsController],
  providers: [SessionAuthGuard],
})
export class MetricsModule {}
