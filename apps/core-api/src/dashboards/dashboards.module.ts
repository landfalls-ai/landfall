// dashboards.module.ts — the dynamic dashboard engine, mounted in core-api
// (feature 003). Event-sourced on the incident timeline (imports IncidentsModule
// for IncidentsService); the credential wall is backed by feature-002's
// PluginRegistry built from config (credentials owned by the plugins, never the
// engine). PersistenceModule/EventsModule/RealtimeModule/AuthModule are @Global.
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PluginRegistry, createPluginRegistry } from '@landfall/signals';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { DashboardsController } from './dashboards.controller';
import { DashboardsEngine } from './dashboards.engine';
import { DashboardsService } from './dashboards.service';

@Module({
  imports: [IncidentsModule],
  controllers: [DashboardsController],
  providers: [
    DashboardsService,
    DashboardsEngine,
    SessionAuthGuard,
    {
      provide: PluginRegistry,
      useFactory: (config: AppConfigService) => createPluginRegistry({ aws: config.aws, datadog: config.datadog }),
      inject: [AppConfigService],
    },
  ],
  exports: [DashboardsService, DashboardsEngine],
})
export class DashboardsModule {}
