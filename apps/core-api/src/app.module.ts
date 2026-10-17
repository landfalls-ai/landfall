// core-api application root module.
// Wires the shared foundations every service inherits (config + health/observability).
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppConfigModule } from '@landfall/config';
import { sharedThrottlerModule } from './rate-limit/throttler-options';
import { AppThrottlerGuard } from './app-throttler.guard';
import { KvModule } from './kv/kv.module';
import { ScheduledJobsModule } from './jobs/scheduled-jobs.module';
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
import { PostmortemsModule } from './postmortems/postmortems.module';
import { TriggersModule } from './triggers/triggers.module';
import { SlackBridgeModule } from './triggers/slack-bridge.module';
import { SignalsModule } from './signals/signals.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { ResourcesModule } from './resources/resources.module';
import { WidgetDataModule } from './widget-data/widget-data.module';
import { LiveMetricsModule } from './live-metrics/live-metrics.module';
import { DiagnosisModule } from './diagnosis/diagnosis.module';
import { EdgeModule } from './edge/edge.module';
import { VettingModule } from './vetting/vetting.module';
import { ArtifactsModule } from './artifacts/artifacts.module';
import { RemediationModule } from './remediation/remediation.module';
import { ScribeModule } from './scribe/scribe.module';
import { IntegrationsModule } from './integrations/integrations.module';
// feature 091 (GitHub issue #308, epic #307) — @Global(), no imports of its own;
// see credential-invalidation.module.ts's header for why (senior design review M1).
import { CredentialInvalidationModule } from './integrations/credential-invalidation.module';
// 604-aws-iam-onboarding (Story 5): a SEPARATE module from IntegrationsModule —
// see its own header for why (TenantPluginRegistry access without recreating
// the IntegrationsModule<->SignalsModule cycle).
import { AwsResourceAccessModule } from './integrations/aws-resource-access.module';
// 20260906-204144-data-source-sdk (US5): the data source marketplace, per-organization
// install state over the same provider registry IntegrationsModule holds.
import { MarketplaceModule } from './marketplace/marketplace.module';
import { MetricsModule } from './metrics/metrics.module';
import { OverviewModule } from './overview/overview.module';
import { VoiceModule } from './voice/voice.module';
import { BusinessImpactModule } from './business-impact/business-impact.module';
import { ArchitectureModule } from './architecture/architecture.module';
import { CommsModule } from './comms/comms.module';
import { OnCallModule } from './oncall/oncall.module';
import { NativeOnCallModule } from './native-oncall/native-oncall.module';
import { MemberContactModule } from './member-contact/member-contact.module';
// specs/20261017-120818-jira-follow-ups: follow-ups and the Jira ticket trace.
import { FollowUpsModule } from './follow-ups/follow-ups.module';
import { WatcherModule } from './incidents/watcher/watcher.module';
import { RealtimeModule } from './realtime/realtime.module';
import { SsoModule } from './sso/sso.module';
import { ScimModule } from './scim/scim.module';
import { AuditModule as AuditQueryModule } from './audit/audit.module';
// specs/20261010-cost-guardrails: the admin-only per-organization AI usage read (GET /o/:slug/ai-usage).
// It brings the guard module with it; each call site's own module imports the guard too.
import { AiUsageModule } from './ai-guardrails/ai-usage.module';
import { McpGatewayModule } from './mcp-gateway/mcp-gateway.module';
import { SloModule } from './slo/slo.module';
import { DemoModule } from './demo/demo.module';
import { SelfMonitoringModule } from './selfmon/selfmon.module';
import { TenantIdpModule } from './tenant-idp/tenant-idp.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { OrgMemoryModule } from './org-memory/org-memory.module';
import { ImprovementsModule } from './improvements/improvements.module';
import { ArchitectureMapModule } from './architecture-map/architecture-map.module';
import { VendorStatusModule } from './vendor-status/vendor-status.module';
import { HeartbeatsModule } from './heartbeats/heartbeats.module';
import { HeartbeatSweepModule } from './heartbeat-sweep/heartbeat-sweep.module';
import { PracticeModule } from './practice/practice.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { MailModule } from './mail/mail.module';
import { FlagsModule } from './flags/flags.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { BuzzModule } from './buzz/buzz.module';
import { InstructionsModule } from './instructions/instructions.module';
// specs/20261003-020000-k8s-cluster-agent: the cluster agent's protocol (also mounted in
// trigger-ingest, where Caddy routes /agents/*) and its session-facing routes and sweep.
import { ClusterAgentProtocolModule } from './cluster-agents/cluster-agent-protocol.module';
import { ClusterAgentsModule } from './cluster-agents/cluster-agents.module';

@Module({
  imports: [
    AppConfigModule.forRoot(),
    // `/health/live` + `/health/ready`, the latter gated on Postgres/Redis/NATS
    // reachability rather than reporting `up` the moment the process boots (#161).
    CoreApiHealthModule,
    AuditModule,
    AuthModule.forRoot(),
    // Pluggable-core Phase 1 (research R9): the one shared Redis client per
    // process and the KeyValueStore / DistributedLock / PubSub ports over it
    // (KV_STORE). @Global; the throttler registration below injects the client
    // from it, so it is listed first.
    KvModule,
    // pluggable-core US2: the ONE scheduler owner; mounted here and in the
    // worker root only (never ingest / realtime-gateway).
    ScheduledJobsModule,
    // Global rate limiter (T094): 300 req / 60s per client on the shared
    // Redis-backed storage, health probes exempt — the ONE registration every
    // root module shares (`rate-limit/throttler-options.ts` carries the
    // issue #170 / PR #1963 / FR-015a rationale that used to sit here).
    sharedThrottlerModule(),
    // Global events backbone — provides OutboxService for domain-event enqueue.
    EventsModule,
    // Feature 102 — server-side product analytics. Global, because a
    // forgotten import in a feature module is a silently missing event.
    AnalyticsModule,
    // Pluggable-core: the one MailTransport per process (MAIL_TRANSPORT).
    // Global for the same reason AnalyticsModule is.
    MailModule,
    // Pluggable-core Phase 3 (research R23): the one OpenFeature provider per
    // process (FEATURE_FLAGS_PROVIDER). @Global; exports FlagsService.
    FlagsModule,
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
    PostmortemsModule,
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
    // 20260921-112107 widget resource identity: `GET /o/:slug/resources?key=` —
    // the organisation's per-entity page (incidents whose widgets/trigger named it).
    ResourcesModule,
    // Feature 046: the capability-token endpoint sandboxed widget code calls
    // instead of holding a credential (FR-030/FR-040).
    WidgetDataModule,
    // specs/20260921-101054-war-room-chat-context (FR-025): the organization's
    // versioned instructions document. Listed before its two consumers
    // (DiagnosisModule, EdgeModule) purely for reading order; it imports
    // neither and depends on Audit/Prisma/Config only.
    InstructionsModule,
    // specs/20261003-020000-k8s-cluster-agent: /agents/v1/* (served by trigger-ingest in
    // production, mounted here so one local process speaks the protocol), the cluster token
    // and involvement routes, and the liveness sweep (owned by the background-worker).
    ClusterAgentProtocolModule,
    ClusterAgentsModule,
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
    FollowUpsModule,
    // Feature 028 — on-call paging + Slack incident-channel mirror + on-call presence.
    OnCallModule,
    // specs/20261017-130858-native-oncall: Landfall's own schedules and policies.
    NativeOnCallModule,
    // specs/20261017-oncall-contact-details: how each member wants to be reached on call.
    MemberContactModule,
    IntegrationsModule,
    // feature 091: @Global(), so this could be imported anywhere — placed here,
    // next to IntegrationsModule, since that's where its one consumer
    // (PrismaConfigStore) lives.
    CredentialInvalidationModule,
    AwsResourceAccessModule,
    MarketplaceModule,
    MetricsModule,
    // The org home page's single read (specs/20261017-request-load-and-caching, phase 5).
    OverviewModule,
    VoiceModule,
    // specs/20261017-business-process-impact: which business processes an incident touches. DEFAULT-OFF
    // (BUSINESS_IMPACT_ENABLED): when unset its routes do not exist and the manager brief is unchanged.
    BusinessImpactModule,
    // 20260825-architecture-auto-mapping: dual-imported here AND in worker-app.module.ts
    // (VoiceModule/OrgMemoryModule's own precedent) — the controller/read/trigger surface
    // needs this process's HTTP routing; the scheduled job and connection-changed reactor
    // exist here too but only ever ACT in background-worker, via runsBackgroundRole.
    ArchitectureModule,
    // Feature 054 — Org Memory: per-organization institutional memory that
    // closes the loop between incidents (extraction on close, downgrade
    // detection, admin view/correct/delete, Edge Bridge history + summary).
    OrgMemoryModule,
    // specs/20261002-second-brain-learning-cycle: the Improvements list
    // (GET/PATCH /o/:slug/improvements). Listed explicitly, like every module
    // here, though OrgMemoryModule also imports it for the learning pass.
    ImprovementsModule,
    // specs/20260825-architecture-map: explicit direct import (not relied on
    // transitively via OrgMemoryModule) matching this codebase's own
    // "list every module explicitly" convention (see OrgMemoryModule itself).
    ArchitectureMapModule,
    // specs/20260825-vendor-status-watch (epic #2029): dual-imported here AND in
    // worker-app.module.ts, mirroring ArchitectureMapModule's own precedent immediately above —
    // the controller only ever ACTS here; the poll job only ever acts in background-worker
    // (runsBackgroundRole gates).
    VendorStatusModule,
    // specs/066-tenant-heartbeats + specs/067-heartbeat-sweep (epic #199): HeartbeatsModule's
    // CRUD/ping routes are tenant-facing (mounted everywhere, like MaintenanceWindowsModule);
    // HeartbeatSweepModule's own job only actually fires where BACKGROUND_ROLES includes
    // 'sweeps' (background-worker) — dual-imported here AND in worker-app.module.ts, mirroring
    // VendorStatusModule's own precedent immediately above.
    HeartbeatsModule,
    HeartbeatSweepModule,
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
    AiUsageModule,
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
    // Demo sandbox (specs/20261002-124029-practice-rooms, code name `practice`): a member
    // picks a scenario on the Incidents page and the product opens a real room on a
    // sandbox built for that run. Dark by default (`PRACTICE_ENABLED=off`): its routes
    // answer "not enabled" and nothing else happens. Dual-imported here AND in
    // worker-app.module.ts (the HeartbeatSweepModule precedent): the routes act here,
    // `PracticeTickJob` only where BACKGROUND_ROLES includes 'sweeps'.
    PracticeModule,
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
