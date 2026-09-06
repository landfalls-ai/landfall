// core-api application root module.
// Wires the shared foundations every service inherits (config + health/observability).
import { Module, ExecutionContext } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule, AppConfigService } from '@landfall/config';
import { RedisThrottlerStorage } from './rate-limit/redis-throttler-storage';
import { AppThrottlerGuard } from './app-throttler.guard';
import { AuthModule } from '@landfall/auth';
import { EventsModule } from '@landfall/events';
import { AuditModule } from '@landfall/observability';
import { AppController } from './app.controller';
import { CoreApiHealthModule } from './health/core-api-health.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { PasswordAuthModule } from './auth/auth.module';
import { DevServiceLoginModule } from './auth/dev-service-login.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { InvitationsModule } from './invitations/invitations.module';
import { BillingModule } from './billing/billing.module';
import { IncidentsModule } from './incidents/incidents.module';
import { IncidentShareModule } from './incidents/incident-share.module';
import { TriggersModule } from './triggers/triggers.module';
import { SlackBridgeModule } from './triggers/slack-bridge.module';
import { SignalsModule } from './signals/signals.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { WidgetDataModule } from './widget-data/widget-data.module';
import { LiveMetricsModule } from './live-metrics/live-metrics.module';
import { DiagnosisModule } from './diagnosis/diagnosis.module';
import { EdgeModule } from './edge/edge.module';
import { VettingModule } from './vetting/vetting.module';
import { ArtifactsModule } from './artifacts/artifacts.module';
import { RemediationModule } from './remediation/remediation.module';
import { ScribeModule } from './scribe/scribe.module';
import { IntegrationsModule } from './integrations/integrations.module';
// 20260906-204144-data-source-sdk (US5): the data source marketplace, per-organization
// install state over the same provider registry IntegrationsModule holds.
import { MarketplaceModule } from './marketplace/marketplace.module';
import { MetricsModule } from './metrics/metrics.module';
import { VoiceModule } from './voice/voice.module';
import { CommsModule } from './comms/comms.module';
import { OnCallModule } from './oncall/oncall.module';
import { WatcherModule } from './incidents/watcher/watcher.module';
import { RealtimeModule } from './realtime/realtime.module';
import { SsoModule } from './sso/sso.module';
import { ScimModule } from './scim/scim.module';
import { AuditModule as AuditQueryModule } from './audit/audit.module';
import { McpGatewayModule } from './mcp-gateway/mcp-gateway.module';
import { SloModule } from './slo/slo.module';
import { DemoModule } from './demo/demo.module';
import { SelfMonitoringModule } from './selfmon/selfmon.module';
import { TenantIdpModule } from './tenant-idp/tenant-idp.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { OrgMemoryModule } from './org-memory/org-memory.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { BuzzModule } from './buzz/buzz.module';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    // `/health/live` + `/health/ready`, the latter gated on Postgres/Redis/NATS
    // reachability rather than reporting `up` the moment the process boots (#161).
    CoreApiHealthModule,
    AuditModule,
    AuthModule.forRoot(),
    // Global rate limiter (T094). Generous ceiling (300 req / 60s per client)
    // so it protects against abuse without tripping the integration suite.
    //
    // Hardening pass (issue #170): backed by a shared, Redis-based storage
    // (`RedisThrottlerStorage`) instead of the default in-process `Map`, so the
    // budget is consistent across replicas and survives a deploy. Fail-open on
    // a Redis error lives inside the storage itself (FR-013), so both this
    // global guard and `McpThrottlerGuard`/`SessionThrottlerGuard` inherit it
    // automatically.
    //
    // PR #1963 review round 3 (blocking finding 2b, corrects the FR-003a
    // fix's first attempt): this `throttlers` array deliberately holds ONLY
    // `default`. An earlier version also registered a named `mcp` throttler
    // here so `McpGatewayController`'s routes could use it instead of
    // `default` (`@SkipThrottle({ default: true })` + `@Throttle({ mcp:
    // {...} })`) — but `@nestjs/throttler`'s `ThrottlerModule` is `@Global()`
    // (verified against the installed 6.5.0 source), so there is exactly ONE
    // `THROTTLER_OPTIONS` value application-wide, and `@SkipThrottle` is keyed
    // PER THROTTLER NAME (`THROTTLER_SKIP + name`) — skipping `default` did
    // nothing to an `mcp` entry registered HERE, so this global guard (plain
    // `ThrottlerGuard`, IP-tracked, reading the frozen `MCP_RATE_LIMIT`
    // decorator constant) kept enforcing `mcp` on those routes ALONGSIDE
    // `McpThrottlerGuard`'s own, correct, identity-tracked, live-config-driven
    // enforcement — the double-enforcement FR-003a was supposed to remove,
    // just relocated from the `default` bucket to the `mcp` one. The actual
    // fix: `mcp` isn't registered globally at all, so this guard's own
    // `canActivate()` loop never has an `mcp` entry to iterate on those routes
    // (`default` is skipped there, so the loop is a complete no-op); the
    // MCP-specific enforcement now lives entirely in `McpThrottlerGuard`'s own,
    // self-contained throttler options (see that guard's constructor docblock)
    // — reusing this SAME `RedisThrottlerStorage` instance for the actual
    // Redis-backed counting, just with its own separate throttler config.
    //
    // `skipIf` exempts the health-liveness/readiness probes (FR-015a) so a load
    // balancer or kubelet source address never shares its budget with real
    // traffic. Guards non-HTTP execution contexts explicitly — the same global
    // `APP_GUARD` also reaches `RealtimeGateway`'s WebSocket `@SubscribeMessage`
    // handlers, which have no HTTP request/path to match against.
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [{ name: 'default', ttl: 60000, limit: 300 }],
        storage: new RedisThrottlerStorage(config),
        skipIf: (context: ExecutionContext) => {
          if (context.getType() !== 'http') return false;
          const req = context.switchToHttp().getRequest();
          return req?.path === '/health/live' || req?.path === '/health/ready';
        },
      }),
    }),
    // Global events backbone — provides OutboxService for domain-event enqueue.
    EventsModule,
    // Feature 102 — server-side product analytics. Global, because a
    // forgotten import in a feature module is a silently missing event.
    AnalyticsModule,
    // US2 customer onboarding (native app-level magic-link auth + tenancy).
    OrganizationsModule,
    OnboardingModule,
    // Feature 037: native email+password registration/login (default sign-in).
    PasswordAuthModule,
    // Issue #306 — dev-only passwordless service-login for the automated
    // UX-audit routine. Config-gated and DEFAULT-OFF: adds an authentication-
    // bypass endpoint, so when DEV_SERVICE_LOGIN_ENABLED is not 'true' (or
    // NODE_ENV is 'production') no controller is mounted and the route does
    // not exist at all.
    DevServiceLoginModule.register(),
    // US3 teammate invitations (invite / list / revoke / accept).
    InvitationsModule,
    // US5 billing & entitlements (plans, subscription, Stripe webhooks).
    BillingModule,
    // US4 per-org enterprise OIDC SSO configuration (T048).
    SsoModule,
    // US6 inbound SCIM 2.0 provisioning (enable/disable + Users/Groups).
    ScimModule,
    // US7 incident event backbone (append-only timeline + projection).
    IncidentsModule,
    // Feature 037 (US3/US4): incident-scoped invite + human share links.
    IncidentShareModule,
    // Feature 002 US1 — trigger gateway (automated + manual → incident).
    TriggersModule,
    // Landfall Edge US8 — the INBOUND chat bridge (`POST /triggers/slack/:slug`).
    // A SIBLING of TriggersModule rather than part of it: this route casts a
    // VOTE rather than opening an incident, so it needs EdgeModule — and
    // TriggersModule is also the whole public surface of the `trigger-ingest`
    // service, which must not gain EdgeModule's Redis client and timers as a
    // side effect of a route added here. See slack-bridge.module.ts's header.
    SlackBridgeModule,
    // Feature 002 US2 — read-only, credential-proxied telemetry (signals).
    SignalsModule,
    // Feature 002 US5 — read-only timeline watcher (threshold/change enrichment).
    WatcherModule,
    // Feature 003 — dynamic dashboard engine (per-incident, event-sourced on the timeline).
    DashboardsModule,
    // Feature 046: the capability-token endpoint sandboxed widget code calls
    // instead of holding a credential (FR-030/FR-040).
    WidgetDataModule,
    DiagnosisModule,
    LiveMetricsModule,
    EdgeModule,
    // Feature 029 — confidence & context vetting (flag/vote/quarantine wrong
    // context + path confidence). Quarantine excludes items from the two agent-
    // context boundaries + the room feed (hide-not-delete, reversible).
    VettingModule,
    // Feature 025 — shared artifacts (MCP upload → sandboxed viewer).
    // 20260825-service-extraction-roadmap US5: register() mounts the
    // presigned-grant routes only when ARTIFACT_DIRECT_UPLOAD_ENABLED='true'.
    ArtifactsModule.register(),
    RemediationModule,
    ScribeModule,
    CommsModule,
    // Feature 028 — on-call paging + Slack incident-channel mirror + on-call presence.
    OnCallModule,
    IntegrationsModule,
    MarketplaceModule,
    MetricsModule,
    VoiceModule,
    // Feature 054 — Org Memory: per-organization institutional memory that
    // closes the loop between incidents (extraction on close, downgrade
    // detection, admin view/correct/delete, Edge Bridge history + summary).
    OrgMemoryModule,
    WorkflowsModule,
    // 20260905-104436-buzz-acp-integration: the Buzz connection routes, reactor, retry
    // sweep and canvas mirror. Default-off and simulated until an admin connects.
    BuzzModule,
    // US8 realtime propagation (Socket.IO gateway + Redis cross-instance fan-out).
    // 20260825-service-extraction-roadmap US3: register() decides at boot
    // whether the gateway lives here (REALTIME_MODE=local, default) or only
    // the publisher does (remote — the realtime-gateway entrypoint serves the
    // namespace and main.ts binds the Redis emitter instead).
    RealtimeModule.register(),
    // US9 tenant audit-log query (owner/admin-only GET /o/:slug/audit).
    AuditQueryModule,
    // Feature 030 — hosted, remote READ-ONLY MCP gateway for mobile clients
    // (Claude iOS / ChatGPT) over OAuth. Config-gated + default-OFF: mounted
    // only when MCP_GATEWAY_ENABLED='true' (a new internet-facing surface).
    McpGatewayModule.register(),
    // Feature 032, Slice A+B (issue #107) — SLO / error-budget engine: SLO
    // definitions + a stateless scheduled burn-rate evaluator over the
    // existing signal read proxy. Read-only/informational — no auto-triage.
    SloModule,
    // Feature 036 — first-run guided demo: seeds ONE synthetic incident + hosted
    // LocalStack flags on org creation, gated behind the dual-connection wizard.
    // Also imported by OrganizationsModule (the actual seed trigger point);
    // listed here too for discoverability alongside every other feature module.
    DemoModule,
    // Feature 040 — Landfall monitors its own infrastructure. Config-gated and
    // DEFAULT-OFF: adds a public, incident-creating endpoint, so when
    // SELFMON_ENABLED is not 'true' the route does not exist at all.
    SelfMonitoringModule.register(),
    // Feature 043 — per-tenant OIDC federation. Landfall is the RELYING PARTY:
    // the customer's own provider authenticates at the front door and Landfall
    // mints its own org-pinned session. Config-gated and DEFAULT-OFF: when
    // TENANT_IDP_ENABLED is not 'true' no controller is mounted at all, so the
    // routes do not exist. The SERVICES are always provided, because the
    // identity resolver backs the dual-write in registration/invitations/SCIM
    // whether or not federation is switched on.
    TenantIdpModule.register(),
    // Feature 103: personal, revocable CLI/API keys. Always mounted — unlike
    // TenantIdpModule, there is no federation flag to gate this on; API keys
    // are available to every organization regardless of IdP configuration.
    ApiKeysModule,
  ],
  controllers: [AppController],
  // Hardening pass (issue #170), PR #1963 review round 3 (blocking finding
  // 2a): `AppThrottlerGuard` — not the bare `ThrottlerGuard` — so the global
  // guard's tracker is WS-aware and doesn't collapse every tenant's realtime
  // traffic onto one shared bucket (see that guard's own docblock).
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
