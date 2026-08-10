// core-api service entrypoint.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { createLogger, initTelemetry } from '@landfall/observability';
import { AppModule } from './app.module';
import { setupOpenApi } from './openapi';
import { RedisIoAdapter } from './realtime/redis-io.adapter';
import {
  PD_WEBHOOK_BODY_LIMIT,
  isPagerDutyWebhookRequest,
} from './triggers/pagerduty-body-limit';
import {
  OG_WEBHOOK_BODY_LIMIT,
  isOpsgenieWebhookRequest,
} from './triggers/opsgenie-body-limit';

async function bootstrap() {
  initTelemetry('core-api');
  // `rawBody: true` preserves the exact request bytes on `req.rawBody` so the
  // Stripe webhook route can verify signatures (US5) while other routes still
  // get parsed JSON bodies as usual.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: createLogger('core-api'),
    rawBody: true,
  });

  // ORDER MATTERS HERE. Express runs body parsers in registration order and the
  // first one to claim a request marks it parsed, so the narrow parser must be
  // registered BEFORE the permissive one.
  //
  // The public, unauthenticated PagerDuty webhook route (task #237) gets the
  // 512 KB cap its guard documents. Without this it would inherit the 12 MB
  // limit below — and a Nest guard cannot un-buffer bytes Express already read,
  // so the guard's own check could only ever refuse memory it had already spent.
  // See `triggers/pagerduty-body-limit.ts` for why this endpoint and not others.
  app.useBodyParser('json', {
    limit: PD_WEBHOOK_BODY_LIMIT,
    type: isPagerDutyWebhookRequest,
  });

  // The public, unauthenticated Opsgenie webhook route (story #207) gets the
  // same treatment, for the same reason — it had no cap at all until issue #855
  // and was buffering up to 12 MB per unauthenticated request. Registered as its
  // own parser rather than folded into the one above so that each route's cap
  // can move independently; see `triggers/opsgenie-body-limit.ts`.
  app.useBodyParser('json', {
    limit: OG_WEBHOOK_BODY_LIMIT,
    type: isOpsgenieWebhookRequest,
  });

  // Every other route: raise the JSON body limit so a shared artifact near the
  // 5 MiB cap (feature 025) fits as a base64 body (~1.37× overhead). The
  // ArtifactsService still enforces the real 5 MiB cap on the DECODED bytes, so
  // this only lets a valid near-cap upload reach the policy; it never weakens
  // the size guarantee.
  app.useBodyParser('json', { limit: '12mb' });

  // Security headers (T094). core-api serves a cross-origin SPA and a
  // Socket.IO gateway, so relax the two policies that would otherwise break
  // them: the CSP (not meaningful for a pure JSON/WS API and it blocks the
  // Socket.IO client) and Cross-Origin-Resource-Policy (must stay open for
  // cross-origin XHR/WS from the SPA). CORS itself is handled by enableCors.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: false,
    }),
  );

  // Allow the SPA (served cross-origin in dev) to call the API.
  app.enableCors({ origin: true, credentials: true });

  // The OpenAPI document, when `OPENAPI_DOCS_ENABLED=true` (task #407). Mounted
  // after helmet and CORS so the UI inherits the same headers as everything
  // else, and BEFORE listen so no request can arrive at a half-built document.
  // When the flag is anything else this registers no route at all — see
  // `openapi.ts` for why that is the default rather than a guard.
  setupOpenApi(app);

  // Attach the Socket.IO Redis adapter so realtime room broadcasts fan out
  // across every replica (US8, FR-034). Must be wired before the app listens.
  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  const port = process.env.PORT ?? 3001;
  await app.listen(port);
}

void bootstrap();
