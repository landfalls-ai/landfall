// dashboards.module.ts — the dynamic dashboard engine, mounted in core-api
// (feature 003). Event-sourced on the incident timeline (imports IncidentsModule
// for IncidentsService); the credential wall is backed by feature-002's
// PluginRegistry. PersistenceModule/EventsModule/RealtimeModule/AuthModule are @Global.
//
// Feature 046: this module no longer builds its own registry from
// `AppConfigService` — that was the SECOND of three module-scope singletons that
// made every organization read the same AWS account. It imports the one
// per-tenant binding instead, so `SignalsDataProxy` (which holds the registry
// directly, and was one of the five paths the superseded approach missed) becomes
// per-organization with no change to the proxy at all.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SignalsModule } from '../signals/signals.module';
import { TenantSignalsModule } from '../signals/tenant-signals.module';
import { DashboardsController } from './dashboards.controller';
import { DashboardsEngine } from './dashboards.engine';
import { DashboardsService } from './dashboards.service';
import { WidgetBuildService } from './widget-build.service';
import { WidgetCatalogController } from './widget-catalog.controller';

// 20260906-204144-data-source-sdk (T045): `SignalsModule` is imported for `SignalsService`,
// which the engine uses to resolve a source's shape adapter for the render host.
@Module({
  imports: [IncidentsModule, TenantSignalsModule, SignalsModule],
  controllers: [DashboardsController, WidgetCatalogController],
  providers: [DashboardsService, DashboardsEngine, WidgetBuildService, SessionAuthGuard],
  exports: [DashboardsService, DashboardsEngine, WidgetBuildService],
})
export class DashboardsModule {}
