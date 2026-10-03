// core-api service entrypoint. The boot sequence every entrypoint shares
// (telemetry, logger, NestFactory, realtime wiring on the shared Redis client)
// lives in bootstrap/bootstrap-entrypoint.ts (pluggable-core T057); what stays
// here is core-api's own: body-parser caps, helmet, CORS, OpenAPI, port 3001.
import 'reflect-metadata';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { bootstrapEntrypoint } from './bootstrap/bootstrap-entrypoint';
import { setupOpenApi } from './openapi';
import { buildAllowedOrigins, buildCorsOriginCheck } from './cors/cors-allow-list';
import { mcpOAuthCors } from './cors/mcp-oauth-cors';
import {
  PD_WEBHOOK_BODY_LIMIT,
  isPagerDutyWebhookRequest,
} from './triggers/pagerduty-body-limit';
import {
  OG_WEBHOOK_BODY_LIMIT,
  isOpsgenieWebhookRequest,
} from './triggers/opsgenie-body-limit';
import {
  GITHUB_WEBHOOK_BODY_LIMIT,
  isGithubWebhookRequest,
} from './triggers/github-body-limit';
import {
  AM_WEBHOOK_BODY_LIMIT,
  isAlertmanagerWebhookRequest,
} from './triggers/alertmanager-body-limit';
import {
  SLACK_WEBHOOK_BODY_LIMIT,
  isSlackInteractivityRequest,
} from './triggers/slack-body-limit';
import {
  BUZZ_WEBHOOK_BODY_LIMIT,
  isBuzzWebhookFormRequest,
  isBuzzWebhookJsonRequest,
} from './triggers/buzz-body-limit';
import { registerTriggerBodyParsers } from './triggers/trigger-body-limit';
import { registerAgentBodyParsers } from './cluster-agents/agent-body-limit';

async function bootstrap() {
  // Realtime wiring, by mode (20260825-service-extraction-roadmap US3):
  //  - local (default): the Socket.IO Redis ADAPTER, so this process's
  //    gateway fans room broadcasts out across every replica (US8, FR-034).
  //  - remote: this process mounts NO gateway (RealtimeModule.register()) —
  //    RealtimePublisher is bound to the Socket.IO Redis EMITTER instead, so
  //    every appendEvent broadcast reaches the realtime-gateway service's
  //    connected rooms.
  // Both ride the shared REDIS_CLIENT (KvModule) and are wired before listen.
  //
  // `rawBody: true` preserves the exact request bytes on `req.rawBody` so the
  // Stripe webhook route can verify signatures (US5) while other routes still
  // get parsed JSON bodies as usual.
  const { app, port, config: appConfig } = await bootstrapEntrypoint({
    serviceName: 'core-api',
    module: AppModule,
    // 3001 is core-api's own historical default, unchanged — the shared
    // schema deliberately does not supply one (sandbox-worker's default
    // differs; see libs/config/src/config.schema.ts's PORT comment).
    defaultPort: 3001,
    realtime: (config) => (config.realtimeMode === 'remote' ? 'publisher' : 'gateway'),
    nestOptions: { rawBody: true },
  });

  // Every deployed environment sits behind exactly one reverse proxy (Caddy on
  // AWS; none locally, where this is a harmless no-op) that sets `X-Forwarded-For`.
  // Without this, Express's default `trust proxy=false` makes any middleware
  // that keys on the caller's IP from that header refuse to trust it. The MCP
  // gateway's SDK-provided OAuth handlers (`authorize`/`token`/`register`, see
  // `mcp-gateway.controller.ts`) each carry a default `express-rate-limit`
  // limiter that hit exactly this: it *throws* `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`
  // out of a raw Express middleware Nest doesn't wrap, so the request 500s with
  // zero trace in our own logs — silently breaking every real OAuth token
  // exchange behind Caddy (found live 2026-08-29, debugging the first real
  // Claude Desktop connection attempt against the manager connector — feature
  // 042/5.2.1 had never been exercised end-to-end before).
  app.set('trust proxy', 1);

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

  // The public, unauthenticated GitHub App webhook route (feature 20260818,
  // GitHub source-control integration) — same treatment as PagerDuty/Opsgenie
  // above and for the same reason. One route, platform-wide, no `:slug` (a
  // GitHub App has exactly one webhook URL — research D8(a)); see
  // `triggers/github-body-limit.ts`.
  app.useBodyParser('json', {
    limit: GITHUB_WEBHOOK_BODY_LIMIT,
    type: isGithubWebhookRequest,
  });

  // The public, unauthenticated Alertmanager webhook route (20260824-otel-collector, US3) — same
  // treatment as PagerDuty/Opsgenie/GitHub above and for the same reason; see
  // `triggers/alertmanager-body-limit.ts`.
  app.useBodyParser('json', {
    limit: AM_WEBHOOK_BODY_LIMIT,
    type: isAlertmanagerWebhookRequest,
  });

  // The public, unauthenticated Slack interactivity route (Landfall Edge US8) —
  // same treatment as the four above, with ONE difference that is the reason it
  // needs its own registration rather than joining them: Slack interactivity
  // posts `application/x-www-form-urlencoded`, not JSON, so this is an
  // `urlencoded` parser and its matcher is `formWebhookRequestMatcher`. A JSON
  // matcher does not claim it, and the delivery would inherit the global
  // urlencoded parser instead — the exact defect issue #855 found on the
  // Opsgenie route, arriving by a different door. `rawBody: true` above installs
  // its `verify` hook here too, which is what preserves the exact bytes Slack's
  // v0 signature is computed over; see `triggers/slack-body-limit.ts`.
  app.useBodyParser('urlencoded', {
    limit: SLACK_WEBHOOK_BODY_LIMIT,
    type: isSlackInteractivityRequest,
    extended: false,
  });

  // The public, unauthenticated Buzz workflow webhook route
  // (20260905-104436-buzz-acp-integration, US4) — same treatment as the five
  // above. TWO registrations, one per content type: whether Buzz's workflow
  // runner serializes a `call_webhook` body as JSON or as a form is unverified
  // until the captured delivery lands, so both encodings are capped rather
  // than one guessed; see `triggers/buzz-body-limit.ts`.
  app.useBodyParser('json', {
    limit: BUZZ_WEBHOOK_BODY_LIMIT,
    type: isBuzzWebhookJsonRequest,
  });
  app.useBodyParser('urlencoded', {
    limit: BUZZ_WEBHOOK_BODY_LIMIT,
    type: isBuzzWebhookFormRequest,
    extended: false,
  });

  // Every other route: raise the JSON body limit so a shared artifact near the
  // 5 MiB cap (feature 025) fits as a base64 body (~1.37× overhead). The
  // ArtifactsService still enforces the real 5 MiB cap on the DECODED bytes, so
  // this only lets a valid near-cap upload reach the policy; it never weakens
  // the size guarantee.
  // pluggable-core US4 (T092): every registered TriggerProvider's maxBodyBytes
  // becomes a typed parser for its own generic /triggers/<id> route, registered
  // BEFORE the permissive parser below so the cap applies (the legacy
  // per-provider routes above keep their own registrations).
  registerTriggerBodyParsers(app);
  // specs/20261003-020000-k8s-cluster-agent: the cluster agent protocol's caps (a result up to
  // 4 MiB, every other call 64 KiB), before the permissive parser below.
  registerAgentBodyParsers(app);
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

  // Hardening pass (issue #171): the MCP gateway's public OAuth surface
  // (discovery/DCR/token/revoke) must stay reachable from any origin,
  // WITHOUT credentials, regardless of the narrowed allow-list below —
  // mounted BEFORE enableCors so it is not shadowed by it.
  app.use(mcpOAuthCors());

  // Hardening pass (issue #171): replaces `origin: true` (reflect-any-origin)
  // with an explicit allow-list built from WEB_BASE_URL (the SPA's own
  // origin), PUBLIC_BASE_URL (the API's own public origin — covers the
  // API-hosted OpenAPI UI, not a second front-end origin), and any
  // ADDITIONAL_CORS_ORIGINS (a real 2026-08-21 production bug: a second
  // CloudFront alias for the same deployed SPA was silently CORS-rejected —
  // see `buildAllowedOrigins`'s own comment). Any
  // http://localhost:*/http://127.0.0.1:* origin is additionally allowed
  // outside production, so a Vite dev server that landed on a non-default
  // port (Vite increments past 5173 when it's taken) is not locked out.
  const corsAllowedOrigins = buildAllowedOrigins(appConfig);
  app.enableCors({
    origin: buildCorsOriginCheck(corsAllowedOrigins, {
      allowLocalhostInDev: process.env.NODE_ENV !== 'production',
    }),
    credentials: true,
    // Feature 20260904-091743: the audit export's filename and cap flag ride on
    // response headers the SPA reads from a cross-origin fetch. Without this
    // the browser hides them and the download falls back to a generic name.
    exposedHeaders: ['Content-Disposition', 'X-Landfall-Export-Capped'],
    // Let the browser reuse a preflight for two hours (Chromium's ceiling;
    // Firefox allows more). Without it Chromium caches each preflight for 5s,
    // so every authenticated call from the SPA paid a second round trip: about
    // 310ms instead of 160ms per request from Israel to us-east-1 (measured
    // 2026-09-27), and a 5s poll missed the cache every time.
    maxAge: 7200,
  });

  // The OpenAPI document, when `OPENAPI_DOCS_ENABLED=true` (task #407). Mounted
  // after helmet and CORS so the UI inherits the same headers as everything
  // else, and BEFORE listen so no request can arrive at a half-built document.
  // When the flag is anything else this registers no route at all — see
  // `openapi.ts` for why that is the default rather than a guard.
  setupOpenApi(app);

  // Dispatch Nest's lifecycle shutdown events on SIGTERM/SIGINT (issue #160).
  // Without this every `OnModuleDestroy` in the process is dead code on a real
  // shutdown, and each rolling deploy drops Postgres connections rather than
  // closing them, skips the NATS drain, and kills the 1s outbox relay mid-tick.
  //
  // Registered BEFORE `listen()` so no request can arrive at a process that
  // would not clean up after itself.
  //
  // NOTE on the second SIGTERM listener in this process: `initTelemetry()` above
  // installs its own `process.once('SIGTERM')` that flushes spans and re-raises
  // the signal. Node dispatches a signal to ALL registered listeners, so both
  // that flush and this teardown run — they are not in competition. The re-raise
  // is likewise safe: each handler removes itself before re-raising, so the
  // final raise lands on an empty listener set and takes the default exit.
  app.enableShutdownHooks();

  await app.listen(port);
}

void bootstrap();
