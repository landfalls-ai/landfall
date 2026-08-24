// trigger-ingest.main.ts — 20260825-service-extraction-roadmap US2: the
// public webhook surface's own entrypoint (plan F13). Serves the exact paths
// contracts/ingest-routing.md routes here; everything else stays core-api's.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Redis } from 'ioredis';
import { Emitter } from '@socket.io/redis-emitter';
import type { Namespace } from 'socket.io';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppConfigService } from '@landfall/config';
import { IngestAppModule } from './ingest/ingest-app.module';
import { RealtimePublisher } from './realtime/realtime.publisher';
import { PD_WEBHOOK_BODY_LIMIT, isPagerDutyWebhookRequest } from './triggers/pagerduty-body-limit';
import { OG_WEBHOOK_BODY_LIMIT, isOpsgenieWebhookRequest } from './triggers/opsgenie-body-limit';
import { GITHUB_WEBHOOK_BODY_LIMIT, isGithubWebhookRequest } from './triggers/github-body-limit';
import { AM_WEBHOOK_BODY_LIMIT, isAlertmanagerWebhookRequest } from './triggers/alertmanager-body-limit';

async function bootstrap(): Promise<void> {
  // FR-014 observability parity (analyze C2): its own service name end to end.
  initTelemetry('trigger-ingest');
  // `rawBody: true` mirrors main.ts — the GitHub signature guard verifies the
  // exact request bytes.
  const app = await NestFactory.create<NestExpressApplication>(IngestAppModule, {
    logger: createLogger('trigger-ingest'),
    rawBody: true,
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
  app.useBodyParser('json', { limit: '12mb' });

  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));

  const config = app.get(AppConfigService);

  // design-review F5: incidents opened here must reach open war rooms live.
  const redisClient = new Redis(config.redisUrl, { lazyConnect: true });
  await redisClient.connect();
  const emitter = new Emitter(redisClient).of('/realtime');
  app.get(RealtimePublisher).bind(emitter as unknown as Namespace);

  app.enableShutdownHooks();

  // 3012: this entrypoint's own default (see config.schema.ts's PORT comment).
  const port = config.port ?? 3012;
  await app.listen(port);
}

void bootstrap();
