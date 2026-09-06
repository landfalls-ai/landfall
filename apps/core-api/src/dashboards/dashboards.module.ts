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
//
// Pluggable-core (T060, research.md R13): `WIDGET_EXECUTOR` is bound here, once,
// from the `WIDGET_EXECUTOR` selector (`resolve-widget-executor.ts`), over the
// engine state this module owns (`WidgetModuleStore`: registry, keys, proxy).
// `DashboardsEngine` consumes the token, never a concrete executor
// (`ports-injected-by-token.spec.ts`). `WidgetDataModule` is imported for the
// capability-token mint the sandbox-worker path needs (feature 046); it is
// already in the root module, so this adds no new boot requirement.
import { Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { WIDGET_EXECUTOR } from '@landfall/dashboard-engine';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { TenantSignalsModule } from '../signals/tenant-signals.module';
import { WidgetDataModule } from '../widget-data/widget-data.module';
import { DashboardsController } from './dashboards.controller';
import { DashboardsEngine } from './dashboards.engine';
import { DashboardsService } from './dashboards.service';
import { resolveWidgetExecutor } from './resolve-widget-executor';
import { WidgetBuildService } from './widget-build.service';
import { WidgetCatalogController } from './widget-catalog.controller';
import { WidgetModuleStore } from './widget-module-store';

@Module({
  imports: [IncidentsModule, TenantSignalsModule, WidgetDataModule],
  controllers: [DashboardsController, WidgetCatalogController],
  providers: [
    DashboardsService,
    WidgetModuleStore,
    {
      provide: WIDGET_EXECUTOR,
      useFactory: (config: AppConfigService, store: WidgetModuleStore) => resolveWidgetExecutor(config, store),
      inject: [AppConfigService, WidgetModuleStore],
    },
    DashboardsEngine,
    WidgetBuildService,
    SessionAuthGuard,
  ],
  exports: [DashboardsService, DashboardsEngine, WidgetBuildService, WIDGET_EXECUTOR],
})
export class DashboardsModule {}
