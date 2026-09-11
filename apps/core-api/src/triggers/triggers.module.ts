import { forwardRef, Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IncidentsModule } from '../incidents/incidents.module';
import { DiagnosisModule } from '../diagnosis/diagnosis.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IngestTokenGuard } from './ingest-token.guard';
import {
  TriggerIngestController,
  TriggersController,
} from './triggers.controller';
import { TriggersService } from './triggers.service';
import { MultiSourceTriggersService } from './multi-source.service';
import {
  MultiSourceTriggerController,
  SimilarIncidentsController,
} from './multi-source.controller';
import { IntegrationsModule } from '../integrations/integrations.module';
// 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state for the
// remote source's trigger door; a leaf module, so no new edge in the cycle-prone graph.
import { SourceInstallModule } from '../marketplace/source-install.module';
import { PagerDutyWebhookController } from './pagerduty.controller';
import { PagerDutyWebhookService } from './pagerduty.service';
import { PagerDutySignatureGuard } from './pagerduty-signature.guard';
import { PagerDutyWebhookSecrets } from './pagerduty-secrets';
// 641-cortex-xdr-integration: Cortex XDR's own per-tenant webhook signing
// secret, resolved the same way PagerDuty's is (an ordinary per-tenant
// integration secret via ConfigStore, cached 60s) — no controller/guard
// subclass of its own, since it goes through the generic
// `TriggerProviderController`/`TriggerWebhookGuard` path (research.md
// Decision 7, M4/M5).
import { CortexXdrWebhookSecrets } from './cortex-xdr-secrets';
import { WebhookRejectionAudit } from './webhook-rejection-audit';
import { OpsgenieWebhookController } from './opsgenie-webhook.controller';
import { OpsgenieWebhookGuard } from './opsgenie-webhook.guard';
import { OpsgenieLinkService } from './opsgenie-link.service';
import { GithubWebhookController } from './github-webhook.controller';
import { GithubWebhookSignatureGuard } from './github-webhook-signature.guard';
import { GithubTriggerService } from './github.service';
import { AlertmanagerWebhookController } from './alertmanager-webhook.controller';
import { AlertmanagerWebhookGuard } from './alertmanager-webhook.guard';
import { BuzzWebhookController } from './buzz-webhook.controller';
import { BuzzWebhookGuard } from './buzz-webhook.guard';
import { TriggerProviderRegistry, defaultTriggerProviderRegistry } from './registry';
import { TriggerWebhookGuard } from './trigger-webhook.guard';
import { TriggerProviderController } from './triggers-provider.controller';
// specs/20260910-222116-maintenance-suppression-windows (epic #201): the suppression check
// TriggersService.ingest() calls at its guarded entry point (research.md R4) — a sibling module,
// imported here for MaintenanceWindowsService injection alone, the same shape IntegrationsModule
// is imported for CONFIG_STORE.
import { MaintenanceWindowsModule } from '../maintenance-windows/maintenance-windows.module';
// 195-paging-sync: PagingLinkService (room-link-note drafting, T028/T042) lives
// in CommsModule. One-directional — CommsModule imports only IncidentsModule/
// IntegrationsModule, neither of which imports TriggersModule, so this creates
// no cycle (unlike DiagnosisModule below, which genuinely needs `forwardRef`).
import { CommsModule } from '../comms/comms.module';

/**
 * Trigger gateway module (feature 002, US1). Turns automated (ingest-token) and
 * manual (session) triggers into tenant-scoped incidents seeded on the existing
 * event backbone. Imports {@link IncidentsModule} for the incident create/append
 * backbone and AuditModule for the audit writer; relies on the global
 * PersistenceModule (Prisma), AppConfigModule and AuthModule
 * (OpenFgaService/PoliciesGuard).
 */
@Module({
  // `forwardRef` on DiagnosisModule: since task #235, EdgeModule imports this
  // module, which closes the cycle
  //   TriggersModule → DiagnosisModule → VettingModule → EdgeModule → TriggersModule
  // and leaves whichever file loads first holding an `undefined` for the next.
  // This is the exact position CI reported as "the module at index [2] ... is
  // undefined", and deferring it here is what lets the graph resolve at all.
  // `IntegrationsModule` is imported for CONFIG_STORE alone (story #206): the
  // PagerDuty webhook signing secret is an ordinary per-tenant integration
  // secret, held by feature 041's SecretsBackend like every other credential
  // rather than in a new store of this feature's own.
  imports: [
    IncidentsModule,
    AuditModule,
    IntegrationsModule,
    SourceInstallModule,
    MaintenanceWindowsModule,
    CommsModule,
    forwardRef(() => DiagnosisModule),
  ],
  controllers: [
    TriggerIngestController,
    TriggersController,
    MultiSourceTriggerController,
    SimilarIncidentsController,
    PagerDutyWebhookController,
    // Story #207 / task #391. Registering the controller is what makes
    // `POST /triggers/opsgenie` exist; its guard and link service are providers
    // below. Nothing here is feature-flagged: unlike feature 040's SNS endpoint,
    // this route is inert until an organization issues itself a webhook secret,
    // because the guard's only way to resolve a tenant is a stored secret hash
    // and no organization has one by default.
    OpsgenieWebhookController,
    // Feature 20260818 (US6). Registering the controller is what makes
    // `POST /triggers/github` exist. Unlike PagerDuty/Opsgenie this route is
    // inert until the PLATFORM (not a tenant) has a GitHub App configured at
    // all — `GithubAppAuth.enabled` — since the webhook secret it verifies
    // against is `AppConfigService.githubApp`, not a per-tenant secret.
    GithubWebhookController,
    // 20260824-otel-collector (US3). Registering the controller is what makes
    // `POST /triggers/alertmanager` exist. Like Opsgenie's route (and unlike GitHub/PagerDuty
    // above), this route is inert until an organization issues itself a webhook secret — the
    // guard's only way to resolve a tenant is a stored secret hash, and no organization has one
    // by default.
    AlertmanagerWebhookController,
    // 20260905-104436-buzz-acp-integration (US4). Registering the controller is what makes
    // `POST /triggers/buzz/:slug` exist. Like Opsgenie's and Alertmanager's routes it is inert
    // until an organization issues itself a Buzz trigger secret — the guard's only way to
    // resolve a tenant is a stored secret hash, and no organization has one by default.
    BuzzWebhookController,
    // pluggable-core US4 (research.md R17). `POST /triggers/<provider>[/<slug>]`
    // for EVERY registered `TriggerProvider`, guarded by the one generic
    // `TriggerWebhookGuard`. Registered LAST on purpose: Express matches routes
    // in registration order, so the per-provider controllers above keep
    // answering their own URLs for the compatibility release, and this one
    // answers the same URLs' generic spelling plus the providers that have no
    // controller of their own (Grafana, and the ingest-token family by name).
    TriggerProviderController,
  ],
  providers: [
    // The registry of shipped providers — a plain object, provided under its
    // class token so injected code and the hand-constructed thin guards hold
    // the SAME instance.
    { provide: TriggerProviderRegistry, useValue: defaultTriggerProviderRegistry() },
    TriggerWebhookGuard,
    TriggersService,
    MultiSourceTriggersService,
    IngestTokenGuard,
    SessionAuthGuard,
    PagerDutyWebhookService,
    PagerDutySignatureGuard,
    PagerDutyWebhookSecrets,
    WebhookRejectionAudit,
    OpsgenieWebhookGuard,
    OpsgenieLinkService,
    GithubWebhookSignatureGuard,
    GithubTriggerService,
    AlertmanagerWebhookGuard,
    BuzzWebhookGuard,
    CortexXdrWebhookSecrets,
  ],
  // Exported for EdgeModule's join-before-create resolver (story #192, task
  // #235), which opens a provisional incident through the SAME ingest path
  // rather than growing a second way to create one.
  exports: [TriggersService],
})
export class TriggersModule {}
