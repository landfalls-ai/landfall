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
import { PagerDutyWebhookController } from './pagerduty.controller';
import { PagerDutyWebhookService } from './pagerduty.service';
import { PagerDutySignatureGuard } from './pagerduty-signature.guard';
import { PagerDutyWebhookSecrets } from './pagerduty-secrets';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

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
    forwardRef(() => DiagnosisModule),
  ],
  controllers: [
    TriggerIngestController,
    TriggersController,
    MultiSourceTriggerController,
    SimilarIncidentsController,
    PagerDutyWebhookController,
  ],
  providers: [
    TriggersService,
    MultiSourceTriggersService,
    IngestTokenGuard,
    SessionAuthGuard,
    PagerDutyWebhookService,
    PagerDutySignatureGuard,
    PagerDutyWebhookSecrets,
    WebhookRejectionAudit,
  ],
  // Exported for EdgeModule's join-before-create resolver (story #192, task
  // #235), which opens a provisional incident through the SAME ingest path
  // rather than growing a second way to create one.
  exports: [TriggersService],
})
export class TriggersModule {}
