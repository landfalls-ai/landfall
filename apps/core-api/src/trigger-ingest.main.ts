// trigger-ingest.main.ts — 20260825-service-extraction-roadmap US2: the
// public webhook surface's own entrypoint (plan F13). Serves the exact paths
// contracts/ingest-routing.md routes here; everything else stays core-api's.
//
// The shared boot sequence (telemetry, logger, the realtime EMITTER binding
// on the shared Redis client — design-review F5: incidents opened here must
// reach open war rooms live) lives in bootstrap/bootstrap-entrypoint.ts
// (pluggable-core T057); the body-parser caps, helmet and port 3012 are this
// entrypoint's own.
import 'reflect-metadata';
import helmet from 'helmet';
import { bootstrapEntrypoint } from './bootstrap/bootstrap-entrypoint';
import { IngestAppModule } from './ingest/ingest-app.module';
import { PD_WEBHOOK_BODY_LIMIT, isPagerDutyWebhookRequest } from './triggers/pagerduty-body-limit';
import { OG_WEBHOOK_BODY_LIMIT, isOpsgenieWebhookRequest } from './triggers/opsgenie-body-limit';
import { GITHUB_WEBHOOK_BODY_LIMIT, isGithubWebhookRequest } from './triggers/github-body-limit';
import { AM_WEBHOOK_BODY_LIMIT, isAlertmanagerWebhookRequest } from './triggers/alertmanager-body-limit';
import { registerTriggerBodyParsers } from './triggers/trigger-body-limit';
import { registerAgentBodyParsers } from './cluster-agents/agent-body-limit';

async function bootstrap(): Promise<void> {
  // `rawBody: true` mirrors main.ts — the GitHub signature guard verifies the
  // exact request bytes.
  const { app, port } = await bootstrapEntrypoint({
    serviceName: 'trigger-ingest',
    module: IngestAppModule,
    // 3012: this entrypoint's own default (see config.schema.ts's PORT comment).
    defaultPort: 3012,
    realtime: 'publisher',
    nestOptions: { rawBody: true },
  });

  // SAME parser registration order as core-api's main.ts (narrow before
  // permissive — Express body parsers run in order and the first to claim a
  // request wins), so every provider's byte cap is byte-identical (FR-006).
  app.useBodyParser('json', { limit: PD_WEBHOOK_BODY_LIMIT, type: isPagerDutyWebhookRequest });
  app.useBodyParser('json', { limit: OG_WEBHOOK_BODY_LIMIT, type: isOpsgenieWebhookRequest });
  app.useBodyParser('json', { limit: GITHUB_WEBHOOK_BODY_LIMIT, type: isGithubWebhookRequest });
  app.useBodyParser('json', { limit: AM_WEBHOOK_BODY_LIMIT, type: isAlertmanagerWebhookRequest });
  // Permissive default kept at core-api's 12mb — the generic `POST /triggers`
  // path inherits this limit TODAY, and US2 promises no provider-facing
  // behavior change; tightening it is a separate decision, not a side effect.
  // pluggable-core US4 (T092): every registered TriggerProvider's maxBodyBytes
  // becomes a typed parser for its own generic /triggers/<id> route, registered
  // BEFORE the permissive parser below so the cap applies (the legacy
  // per-provider routes above keep their own registrations).
  registerTriggerBodyParsers(app);
  // specs/20261003-020000-k8s-cluster-agent: the cluster agent protocol's caps (a result up to
  // 4 MiB, every other call 64 KiB), before the permissive parser below.
  registerAgentBodyParsers(app);
  app.useBodyParser('json', { limit: '12mb' });

  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));

  app.enableShutdownHooks();

  await app.listen(port);
}

void bootstrap();
