import { z } from 'zod';

/**
 * Zod schema for Landfall environment configuration.
 *
 * Keys mirror `.env.example`. Every key carries a sensible default matching
 * `.env.example` so the app validates cleanly in local dev without a `.env`
 * file present.
 */
/** Development-only session key; refused on a deployed environment (see {@link isUnsafeSessionSecret}). */
export const DEV_AUTH_SESSION_SECRET = 'dev-only-session-secret-change-me';

/**
 * True when `secret` must not sign sessions on a deployed environment: empty,
 * or still the development default that anyone can read in this file.
 */
export function isUnsafeSessionSecret(secret: string): boolean {
  const trimmed = secret.trim();
  return trimmed === '' || trimmed === DEV_AUTH_SESSION_SECRET;
}

export const configSchema = z.object({
  NODE_ENV: z.string().default('development'),
  /** Issue #943 — Terraform's own `dev`/`prod` deploy tier, threaded through by
   *  `render-env.sh.tftpl`/`user_data.sh.tftpl`. Both AWS environments set
   *  `NODE_ENV=production` (it's Node's runtime-optimization mode, not a tier
   *  signal), so nothing before this could tell AWS `dev` apart from AWS
   *  `prod`. Empty outside AWS (local dev, CI, unit tests) — a gate that wants
   *  "never in a REAL production" must fall back to `NODE_ENV` in that case,
   *  not treat an empty string as safe. */
  DEPLOY_ENV: z.string().default(''),

  // PostgreSQL (event store + read models + audit)
  DATABASE_URL: z.string().default('postgresql://landfall:landfall@localhost:5432/landfall'),

  // Redis / Valkey (WS pub-sub fan-out, cache, rate limits)
  REDIS_URL: z.string().default('redis://localhost:6379'),

  // NATS JetStream (async bus + event distribution)
  NATS_URL: z.string().default('nats://localhost:4222'),

  // Keycloak (auth, magic link, enterprise OIDC brokering)
  KEYCLOAK_URL: z.string().default('http://localhost:8080'),
  KEYCLOAK_REALM: z.string().default('landfall'),
  KEYCLOAK_CLIENT_ID: z.string().default('landfall-core'),
  KEYCLOAK_CLIENT_SECRET: z.string().default('dev-only-not-a-real-secret'),
  /** Public OAuth 2.1 + PKCE client the `landfall` CLI authenticates with (feature 024). */
  KEYCLOAK_CLI_CLIENT_ID: z.string().default('landfall-cli'),
  /**
   * Feature 043 FR-049 — ISO-8601 instant at which the deprecated-broker-path
   * window closes. Empty (the default) uses the compiled-in deadline in
   * `AppConfigService.keycloakBrokerWindow`; set it only to close the window
   * EARLIER or to move the date deliberately. An unparseable value falls back
   * to the compiled-in deadline rather than leaving the window open.
   */
  KEYCLOAK_BROKER_WINDOW_UNTIL: z.string().default(''),

  // OpenFGA (fine-grained authorization)
  OPENFGA_API_URL: z.string().default('http://localhost:8081'),

  // Stripe (billing) — use stripe-mock locally
  STRIPE_API_BASE: z.string().default('http://localhost:12111'),
  STRIPE_SECRET_KEY: z.string().default('sk_test_dev'),
  STRIPE_WEBHOOK_SECRET: z.string().default('whsec_dev'),

  // Mail (magic-link delivery) — MailHog locally (unauthenticated). Real providers
  // (Gmail, SES, etc.) require SMTP_USER/SMTP_PASSWORD; empty defaults preserve the
  // unauthenticated-relay behavior MailHog and other local dev SMTP catchers expect.
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),

  // OpenTelemetry — OTLP/HTTP collector base endpoint (traces → ${url}/v1/traces).
  // Points at the OpenTelemetry Collector (see deploy/observability). US9/T083.
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default('http://localhost:4318'),
  /** Hardening pass (issue #166): `telemetry.ts` previously read this raw from
   *  `process.env`. `'true'` disables the SDK entirely (test bootstrap sets this). */
  OTEL_SDK_DISABLED: z.string().default('false'),
  /** `telemetry.ts` recognizes exactly one distinction — `'none'` vs everything
   *  else (the `'none'` branch omits `traceExporter`, at which point the
   *  OpenTelemetry SDK itself re-reads this var from `process.env` to decide not
   *  to export, so validating it must not stop `telemetry.ts` from leaving it set
   *  in `process.env`). `'none'` is the value every AWS environment sets today. */
  OTEL_TRACES_EXPORTER: z.enum(['otlp', 'none']).default('otlp'),
  /** 20260824-otel-collector (FR-003a): CORRECTED — this variable now has a real functional
   *  effect. `telemetry.ts`'s `NodeSDK` is constructed with no explicit `metricReaders`, so
   *  `@opentelemetry/sdk-node` builds them itself from THIS var via its own
   *  `getMetricReadersFromEnv()` (a comma-separated list); `'otlp,prometheus'` is what makes
   *  core-api export metrics over OTLP to the Collector AND serve its own direct
   *  Prometheus-format endpoint (on its own HTTP server, :9464 by default — see telemetry.ts),
   *  simultaneously, satisfying FR-002+FR-003 with no new dependency and no new NestJS route.
   *  `validate()` throws on a schema miss, and `initTelemetry` calls it OUTSIDE its own
   *  try/catch — so widening this enum is not optional polish, it is what stops the env change
   *  from crashing core-api's boot. */
  OTEL_METRICS_EXPORTER: z.enum(['otlp', 'none', 'otlp,prometheus']).default('none'),
  /** Whether the structured logger's records also leave the process as OTel log records
   *  (`${OTEL_EXPORTER_OTLP_ENDPOINT}/v1/logs`), each carrying the active span's trace id.
   *  `'none'` (the default) changes nothing: the JSON lines on stdout stay as they were, and
   *  `telemetry.ts` passes an EMPTY `logRecordProcessors` so the SDK does not fall back to its
   *  own env default (which is `otlp`, not `none`). */
  OTEL_LOGS_EXPORTER: z.enum(['otlp', 'none']).default('none'),

  /** Hardening pass (issue #166): each of the four services' own `main.ts` reads
   *  this raw, each with its own historical default (core-api 3001, sandbox-worker
   *  3005) — deliberately optional here rather than schema-defaulted, since one
   *  shared default would silently move whichever service doesn't already use it.
   *  `.positive()` matters: a bare `z.coerce.number()` would accept `PORT=''` as
   *  `0` rather than failing validation. */
  PORT: z.coerce.number().int().positive().optional(),

  // App
  PUBLIC_BASE_URL: z.string().default('http://localhost:3000'),
  WEB_BASE_URL: z.string().default('http://localhost:5173'),
  // Real incident, 2026-08-21: the web app's CloudFront distribution can carry
  // more than one alias (`WEB_BASE_URL` plus e.g. an `additional_aliases` entry
  // in Terraform), and a user landing on any of them is a legitimate origin —
  // but CORS is a single-origin allow-list by construction, so WEB_BASE_URL
  // alone silently locked out every alias but the primary one (a real
  // production login failure, not a hypothetical). Comma-separated, optional,
  // additive to WEB_BASE_URL/PUBLIC_BASE_URL — never a replacement for either.
  ADDITIONAL_CORS_ORIGINS: z.string().default(''),

  // specs/20261003-020000-k8s-cluster-agent: the API base URL an installed cluster agent
  // dials (`{this}/agents/v1/...`), written into the `helm install` command an
  // administrator copies. Empty means "derive it from the administrator's own request to
  // this API" (its Host and X-Forwarded-Proto), which is right behind Caddy in every
  // environment. Set it locally to http://host.docker.internal:3002 so a chart running in
  // OrbStack or kind reaches a core-api on the Mac.
  CLUSTER_AGENT_API_URL: z.string().default(''),

  // Native onboarding session JWT (app-level magic-link path). Signs the
  // short-lived Landfall session token; distinct from Keycloak enterprise SSO.
  AUTH_SESSION_SECRET: z.string().default(DEV_AUTH_SESSION_SECRET),

  // Feature 104: the CLI browser-handoff session's refresh-token lifetime,
  // seconds (sliding — resets on every successful refresh). Byte-identical
  // default to MCP_REFRESH_TOKEN_TTL's own already-proven value (30 days) —
  // a separate name because the two systems may need independent tuning
  // later, not because the numbers should differ today.
  CLI_REFRESH_TOKEN_TTL: z.coerce.number().int().default(2_592_000),
  // How long after a rotation the refresh token it replaced is still accepted
  // as a retry rather than treated as theft (2026-09-27). A client can lose the
  // response that carried its new token: a page reloaded or navigated while
  // the refresh was in flight, a dropped connection. Without a window, its
  // next attempt presents the old token and reuse detection revokes the whole
  // session, which signed a real user out. Within the window only the
  // IMMEDIATELY previous token counts; after it, a replay still revokes the
  // chain. 0 turns the window off.
  CLI_REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(30),

  // AWS — the PLATFORM's own identity (the secret manager, the artifact
  // bucket). Never a telemetry credential for any organization; those are
  // per-organization connections (feature 046).
  //
  // ⚠️ NO DEFAULTS, deliberately. These used to default to LocalStack
  // (`http://localhost:4566` + dummy `test`/`test`), which is right on a laptop
  // and silently WRONG everywhere else: a deployed environment that does not
  // set them got an SDK pointed at a LocalStack inside its own container, with
  // dummy credentials overriding the instance's IAM role. On `dev` that made
  // the first-run demo fail to seed with `connect ECONNREFUSED 127.0.0.1:4566`,
  // because dev's LocalStack runs only `s3,ecs,logs,sts` — no `secretsmanager`
  // — so the secrets backend has to reach real AWS.
  //
  // Unset now means "real AWS via the default credential chain", which is the
  // safe thing to be wrong about. Local dev and CI set all three explicitly
  // (`.env.example`, the integration bootstrap), so nothing there changes.
  AWS_ENDPOINT_URL: z.string().optional(),
  AWS_REGION: z.string().default('us-east-1'),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),

  // Feature 036 — the first-run guided demo's hosted LocalStack sandbox.
  //
  // Feature 046 narrowed what this IS. It used to be a second credential source
  // read on the telemetry path (`config.demoAws`), chosen per incident — which
  // FR-016/SC-006 delete outright. It is now PLATFORM configuration read at
  // exactly one moment: organization creation, where it is copied into that
  // organization's ordinary AWS connection (FR-013). It is not reachable from any
  // read path, and FR-029 explicitly preserves SSM's role for platform config.
  //
  // The env var NAMES are kept so no deployment configuration changes.
  DEMO_AWS_ENDPOINT_URL: z.string().default('http://localhost:4566'),
  DEMO_AWS_REGION: z.string().default('us-east-1'),
  DEMO_AWS_ACCESS_KEY_ID: z.string().default('test'),
  DEMO_AWS_SECRET_ACCESS_KEY: z.string().default('test'),

  // Shared artifacts (feature 025). Bytes live in an S3-compatible object store
  // (LocalStack `s3` in dev/CI via the AWS_* config above; S3/MinIO in prod).
  // `ARTIFACTS_BUCKET` is the single bucket (tenancy/incident scoping is by key
  // prefix); `MAX_ARTIFACT_BYTES` caps a single upload (default 5 MiB).
  ARTIFACTS_BUCKET: z.string().default('landfall-artifacts'),
  MAX_ARTIFACT_BYTES: z.coerce
    .number()
    .int()
    .default(5 * 1024 * 1024),

  // Audio recording egress + retention for voice (feature 051, GitHub issue
  // #124). Ships DEFAULT-OFF: when false the audio upload/list/playback/
  // retention-admin/expire routes are NOT REGISTERED at all and the retention
  // sweep does not run (FR-001/FR-002) — the documented emergency stop.
  // Audio reuses ARTIFACTS_BUCKET above under a distinct key prefix; there is
  // deliberately no separate bucket setting.
  VOICE_AUDIO_ENABLED: z.string().default('false'),
  // Business-process impact (specs/20261017-business-process-impact). DEFAULT-OFF, the same posture as
  // SELFMON_ENABLED and VOICE_AUDIO_ENABLED: when not 'true' the catalog, impact-report and business-impact
  // routes are NOT REGISTERED, the manager brief carries no business section, and the learning pass does not
  // ask for processes. Off is the documented emergency stop.
  BUSINESS_IMPACT_ENABLED: z.string().default('false'),
  // Real voice adapters (2026-09-14). Both DEFAULT to the dev/test stand-ins:
  // a simulated media token and the mock STT. A real provider is chosen by
  // config only, never by the presence of a credential, so the autopilot and
  // CI keep wiring no real media or STT credential (feature 020 SC-003).
  //   VOICE_MEDIA_PROVIDER=livekit  needs LIVEKIT_URL (the SFU's websocket
  //     URL the browser connects to), LIVEKIT_API_KEY and LIVEKIT_API_SECRET
  //     (the pair core-api signs room tokens with; `devkey`/`secret` are the
  //     server's own placeholder pair in --dev mode, see deploy/docker).
  //   VOICE_STT_PROVIDER=openai-compatible  needs VOICE_STT_URL, the base of
  //     an OpenAI-compatible speech API (`<url>/audio/transcriptions`): OpenAI
  //     itself, or a local Whisper server (speaches, faster-whisper-server,
  //     LocalAI) with no key at all. VOICE_STT_MODEL defaults to whisper-1.
  VOICE_MEDIA_PROVIDER: z.enum(['simulated', 'livekit']).default('simulated'),
  LIVEKIT_URL: z.string().optional(),
  // Where core-api itself reaches LiveKit's server API (Egress), when that is
  // not LIVEKIT_URL (2026-09-27). The browser needs the public URL, which can
  // carry a path (`wss://<domain>/rtc`, behind the reverse proxy); the server
  // SDK resolves `/twirp/...` against the URL's ORIGIN and drops that path, so
  // it cannot share it. A deployment that co-locates LiveKit sets the internal
  // address (`http://livekit:7880`). Unset: LIVEKIT_URL, which is right
  // whenever that URL has no path (local dev's `ws://localhost:7880`).
  LIVEKIT_API_URL: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  // All-participants recording (2026-09-20): the LiveKit Egress worker mixes
  // every voice-room participant server-side and uploads the result to
  // ARTIFACTS_BUCKET above. It can't use this instance's own IAM role
  // directly (LiveKit's S3 output config is a generic S3-compatible client,
  // not the AWS SDK credential chain), so it assumes THIS role instead — an
  // ARN Terraform provisions (deploy/aws/modules/app_instance/voice-egress.tf),
  // narrowly scoped to write-only on the voice-recording key prefix. Never a
  // stored access key/secret; unset locally, where LocalStack's AWS_* pair
  // above is used instead.
  LIVEKIT_EGRESS_S3_ROLE_ARN: z.string().optional(),
  VOICE_STT_PROVIDER: z.enum(['mock', 'openai-compatible']).default('mock'),
  VOICE_STT_URL: z.string().optional(),
  VOICE_STT_API_KEY: z.string().optional(),
  VOICE_STT_MODEL: z.string().default('whisper-1'),
  // Platform default / ceiling retention window, in days (FR-022/FR-023). No
  // tenant setting may exceed the max — there is no representable "keep
  // forever" value anywhere in this feature (SC-008).
  VOICE_RETENTION_DAYS_DEFAULT: z.coerce.number().int().default(30),
  VOICE_RETENTION_DAYS_MAX: z.coerce.number().int().default(90),
  // Per-chunk / per-recording byte caps (FR-008) — refused, never truncated.
  VOICE_MAX_AUDIO_CHUNK_BYTES: z.coerce
    .number()
    .int()
    .default(8 * 1024 * 1024),
  VOICE_MAX_RECORDING_BYTES: z.coerce
    .number()
    .int()
    .default(512 * 1024 * 1024),

  // Feature 054 (Org Memory, FR-008): the on-demand read path's timeout. A
  // failed or slow lookup MUST be treated as "nothing on record" — this bound
  // is what makes that enforceable rather than aspirational.
  ORG_MEMORY_QUERY_TIMEOUT_MS: z.coerce.number().int().default(1500),

  // 20260823-grandbo-memory-architecture (research.md R11): the Bedrock model
  // used to embed org-memory entries/query topics in production — a distinct
  // variable from BEDROCK_MODEL_ID (the chat model), threaded through
  // Terraform's own new `bedrock_embedding_model_id` the same way. Read raw by
  // model.mjs's chat-model branch does NOT apply here: this value is consumed
  // by a real NestJS provider (org-memory-embedding.provider.ts), so it goes
  // through this schema like every other DI-reachable config value, rather
  // than process.env directly. Titan Embed v2's own model id is the default.
  BEDROCK_EMBEDDING_MODEL_ID: z.string().default('amazon.titan-embed-text-v2:0'),
  // research.md R8: findRelevant's own embed call needs a SHORT timeout
  // independent of any caller's budget (review S6 — chat-reaction.service.ts's
  // existing 1500ms wrapper must not be starved by a slow embed on top of its
  // own lexical lookup). Deliberately smaller than ORG_MEMORY_QUERY_TIMEOUT_MS
  // above, not reusing it — an embed call is one extra network hop the
  // existing lexical timeout was never budgeted for.
  ORG_MEMORY_EMBED_TIMEOUT_MS: z.coerce.number().int().default(800),

  // specs/20260825-architecture-map (senior design review M1/M2, data-model.md
  // §6): the architecture sub-query's OWN inner timeout inside
  // OrgMemoryReadService.findRelevant() — mirrors ORG_MEMORY_EMBED_TIMEOUT_MS's
  // nested-timeout precedent so a slow/failing architecture lookup degrades to
  // today's org-memory-only result, never blocking or delaying investigation
  // start (FR-018).
  ARCHITECTURE_QUERY_TIMEOUT_MS: z.coerce.number().int().default(800),
  // specs/20260825-architecture-map (research.md R21/S2): how long a
  // status:'processing' ArchitectureSource is trusted before the recovery
  // sweep marks it 'failed' (a worker crash/restart mid-extraction leaves no
  // natural "next event" to retry on, unlike OrgMemoryExtractionService's own
  // abandoned-marker idiom) — deliberately generous (documents can be large,
  // vision extraction slower than text), not a tuned SLA.
  ARCHITECTURE_INGEST_ABANDON_AFTER_MS: z.coerce
    .number()
    .int()
    .default(10 * 60_000),

  // #1035: without a bound, a diagnosis run that never converges (the engine
  // keeps repeating the same handful of queries without ever calling
  // hypothesis()) left the incident stuck in "investigating" indefinitely —
  // observed live. A real, working run concludes in ~15s; two minutes is
  // generous headroom, not a tight deadline.
  DIAGNOSIS_RUN_TIMEOUT_MS: z.coerce.number().int().default(120_000),

  // Feature 046 (FR-009/FR-028) REMOVED `DATADOG_API_BASE`, `DATADOG_API_KEY` and
  // `DATADOG_APP_KEY`. Datadog's signals plugin now reads the SAME per-tenant
  // connection the integrations wizard writes; a process-wide API key cannot be
  // correct for more than one organization, so an env-sourced one is not a
  // fallback but a bug. The simulation harness's mock endpoint lives on the
  // connection's own `apiBase` override field instead.

  // Feature 046 (FR-030/FR-035): signs the ephemeral capability token a widget
  // presents to `POST /widget-data`. A DIFFERENT credential family from a session
  // and from feature 042's connector token — distinct key, distinct audience.
  // No default: `WidgetTokenService` refuses to construct on an empty secret,
  // because a forgeable capability token is worse than no feature at all.
  WIDGET_TOKEN_SECRET: z.string().default(''),

  // Diagnosis agent auto-start (feature 014/015). When 'true', a newly triggered
  // incident automatically starts the propose-only Diagnosis Agent run. Default
  // off so it is an explicit opt-in (and integration tests are undisturbed).
  DIAGNOSIS_AUTOSTART: z.string().default('false'),

  // Diagnosis agent data source (feature 022). 'scenario' = the recorded fixture
  // (deterministic evals/CI); 'live' = the credential-proxied signals plugins
  // (CloudWatch → LocalStack in dev/CTF). Read-only either way.
  DIAGNOSIS_DATA_SOURCE: z.enum(['scenario', 'live']).default('scenario'),
  /** Feature 026: the system agent reacts to human chat messages when enabled. */
  CHAT_REACTION_ENABLED: z.string().default('true'),
  /** Max agent chat reactions per incident per minute (cost/flood bound). */
  CHAT_REACTION_MAX_PER_MIN: z.coerce.number().default(6),
  /** The @-mention token that addresses the system agent in chat. */
  CHAT_AGENT_MENTION: z.string().default('@agent'),
  /** Whether Beacon answers EVERY human message in an open room (`'true'`), or
   *  only a directed address plus an unanswered question (`'false'`).
   *
   *  Recorded reversal (specs/20260921-101054-war-room-chat-context, research
   *  R7, spec FR-021): "Beacon answers EVERY human message" was an operator
   *  directive of 2026-09-13 (PR #2231) and this defaulted to `'true'`. The
   *  operator's brief of 2026-09-21 asks for the opposite: Beacon takes a model
   *  turn only when mentioned, or when a question gets no human reply within a
   *  short window; plain human-to-human text does not. The default is now
   *  `'false'`; `'true'` restores the 2026-09-13 behaviour per deployment. The
   *  reversal is deliberate, not drift. */
  CHAT_REACTION_ALWAYS_REPLY: z.string().default('false'),
  /** specs/20260921-101054-war-room-chat-context (FR-021, research R7): how long
   *  a non-directed question waits for a human answer before Beacon takes the
   *  turn. Milliseconds, >= 0. The per-organization governance setting
   *  `chatQuestionGraceMs` overrides it; this is the fleet fallback. */
  CHAT_REACTION_QUESTION_GRACE_MS: z
    .string()
    .default('20000')
    .transform((raw, ctx) => {
      const n = Number(raw);
      if (!/^\d+$/.test(raw.trim()) || !Number.isFinite(n)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'CHAT_REACTION_QUESTION_GRACE_MS must be a non-negative integer (ms)' });
        return z.NEVER;
      }
      return n;
    }),

  // Feature 029: context-vetting quarantine quorum. An item is quarantined when
  // net-concur >= THRESHOLD AND >= MIN_VOTERS distinct concurring voters (with at
  // least one human — an agent alone can never quarantine a human), OR on a
  // self-retraction, OR a human override. Tunable per deployment.
  VETTING_QUARANTINE_THRESHOLD: z.coerce.number().default(2),
  VETTING_MIN_VOTERS: z.coerce.number().default(2),

  // Feature 034: the context-confidence ADMISSION gate (claims are staged by
  // default and must earn entry into shared context). Product-level kill switch.
  // DEFAULT-ON since feature 20260903-101046 (Main-Context Governance, FR-027,
  // operator decision 2026-09-03): the gate is enforcing for every organization
  // unless an operator sets this to `false` fleet-wide. The EFFECTIVE gate for a
  // tenant is this flag AND the per-tenant `Organization.admissionPolicy.mode`
  // (migration 0053 set every row to `on`; NULL now resolves to `on` too); this
  // flag being false still makes the whole gate a pass-through, byte-identical
  // to pre-034 behavior (SC-014), which is what keeps it a kill switch.
  ADMISSION_GATE_ENABLED: z.string().default('true'),

  // Feature 028: the on-call Slack-channel mirror reacts to material status changes
  // and refreshes the dedicated channel's status. Default ON, but note this only
  // records DRY-RUN previews unless a tenant admin has enabled REAL egress (which is
  // itself default-OFF + human-approval-gated) — so nothing posts to a real Slack
  // workspace by default.
  ONCALL_MIRROR_ENABLED: z.string().default('true'),
  /** Max channel-mirror refreshes per incident per minute (flood bound). */
  ONCALL_MIRROR_MAX_PER_MIN: z.coerce.number().default(12),

  // Handoff brief (specs/20261017-103618-handoff-brief): the catch-up brief is sent
  // to the incoming on-call responder, and a resolve summary to the mirrored
  // channel, WITHOUT a person approving each message. Default ON because the
  // operator asked for automatic sends; 'false' is the kill switch (briefs are
  // recorded as skipped, nothing leaves the product). Real delivery is still
  // behind each organization's own real-egress opt-in.
  CATCH_UP_AUTO_SEND: z.string().default('true'),

  // Routing rules and automatic paging (specs/20261017-oncall-routing-autopage,
  // constitution v2.3.4). An organization's approved routing rules page the
  // routed policy's first step without a per-message approval. 'false' is the
  // platform off switch: no automatic page, no held release, and no escalation
  // of a routed chain, whatever the approvals say. The cap is per organization:
  // at most AUTO_PAGE_MAX_ROUNDS automatic rounds per AUTO_PAGE_WINDOW_MINUTES.
  AUTO_PAGE_ENABLED: z.string().default('true'),
  AUTO_PAGE_MAX_ROUNDS: z.coerce.number().int().min(0).default(10),
  AUTO_PAGE_WINDOW_MINUTES: z.coerce.number().int().min(1).default(10),

  // Comms egress webhook (feature 016). When set (dev/CI), approved comms messages
  // POST to this LOCAL mock endpoint (Slack/Teams/PagerDuty-shaped) instead of the
  // dry-run simulation adapter. NEVER a real provider — real integrations are 018.
  COMMS_WEBHOOK_URL: z.string().default(''),

  // Org dashboard demo seeding (feature 019c). When 'true', a newly created org is
  // seeded with a few demo incidents so the dashboard is explorable on day one.
  // Default false — production orgs start empty.
  SEED_DEMO_INCIDENTS: z.string().default('false'),

  // First-run guided demo (feature 036). When 'true', a newly created org is
  // seeded with ONE synthetic demo incident + the hosted LocalStack's CTF flags,
  // gated behind a dual-connection wizard. Separate flag from SEED_DEMO_INCIDENTS
  // (019c's ambient demos are a different, incompatible mechanism — see 036's
  // research.md Decision 5). Default false — matches today's demo-seeding posture.
  FIRST_RUN_DEMO_ENABLED: z.string().default('false'),

  // Demo sandbox (specs/20261002-124029-practice-rooms, code name `practice`): a
  // member picks a scenario on the Incidents page and the product opens a real
  // room on a sandbox that belongs to that one run. Ships dark.
  //   PRACTICE_ENABLED            'off' (default) | 'all' | comma-separated organization slugs.
  //                               While on for an organization it replaces the older
  //                               first-run guided demo there (FIRST_RUN_DEMO_ENABLED).
  //   PRACTICE_MAX_CONCURRENT     runs in progress across every organization; a start past
  //                               it is refused. The hosted sandbox is one small instance.
  //   PRACTICE_ENGINE_ENDPOINT_URL where the SERVER reaches the sandbox to build and tick a
  //                               run (in AWS: the container's own network address, so the
  //                               tick job stays off the public edge and its rate limit).
  //                               Unset: DEMO_AWS_ENDPOINT_URL, the public address people and
  //                               the room's data source use.
  PRACTICE_ENABLED: z.string().default('off'),
  PRACTICE_MAX_CONCURRENT: z.coerce.number().int().min(0).default(1),
  PRACTICE_ENGINE_ENDPOINT_URL: z.string().default(''),

  // Feature 042 (superseding 030): the hosted MANAGER CONNECTOR — a remote MCP
  // endpoint for Claude mobile / Claude desktop / ChatGPT mobile, for which
  // Landfall is its OWN OAuth authorization server (no Keycloak on this path).
  // A public internet-facing surface, so it is default-OFF and that IS the kill
  // switch: when false the module mounts no controller and no metadata at all.
  MCP_GATEWAY_ENABLED: z.string().default('false'),
  /**
   * The PRE-REGISTERED public client id used when `MCP_DCR_ENABLED=false`
   * (research D4). Feature 030 used this as a Keycloak client reference; it is
   * no longer that — Landfall issues its own client records now.
   */
  MCP_MOBILE_CLIENT_ID: z.string().default('landfall-mobile'),
  /** Max remote MCP requests per authenticated identity per minute (tighter than
   *  the global 300/60s; a public read surface must not be abusable — SC-007). */
  MCP_GATEWAY_RATE_LIMIT: z.coerce.number().int().default(60),
  /**
   * ⚠️ THE CREDENTIAL-FAMILY SEPARATION ⚠️
   *
   * The HS256 secret the connector's own access tokens are signed with. REQUIRED
   * when the gateway is enabled, and it MUST DIFFER from `AUTH_SESSION_SECRET` —
   * startup fails otherwise (contracts/oauth.md §5). If the connector minted
   * ordinary session credentials, one consent tap on a self-registered
   * third-party client would yield full platform API access on a public
   * endpoint. Two independent mechanisms keep the families apart: a distinct key
   * (this) AND a distinct audience (`landfall-mcp`), so neither a key mix-up nor
   * a code change alone can merge them.
   */
  MCP_TOKEN_SECRET: z.string().optional(),
  /** Connector access-token lifetime, seconds. Short by design. */
  MCP_ACCESS_TOKEN_TTL: z.coerce.number().int().default(1800),
  /** Connector refresh-token lifetime, seconds (sliding). Default 30 days. */
  MCP_REFRESH_TOKEN_TTL: z.coerce.number().int().default(2_592_000),
  /** RFC 7591 dynamic client registration. Independently disableable (FR-007). */
  MCP_DCR_ENABLED: z.string().default('true'),
  /** Total registered clients allowed. At the cap, registration FAILS CLOSED. */
  MCP_DCR_MAX_CLIENTS: z.coerce.number().int().default(500),
  /** ChatGPT capability aliases (research D14). Off until live evidence says otherwise. */
  MCP_CHATGPT_COMPAT: z.string().default('false'),

  // Feature 038 — usage analytics pseudonym salt. Optional so core-api boots
  // normally without it (local dev, CI): when unset, GET /me simply omits
  // `analyticsId` and the client stays anonymous. When set, it MUST be a
  // permanent per-environment value — rotating it re-pseudonymizes every user
  // and severs funnel continuity (data-model.md §4). Never logged, never
  // returned in any response.
  ANALYTICS_ID_SALT: z.string().optional(),

  // Feature 102 — server-side product analytics. Both optional, and the
  // emitter is a complete no-op unless BOTH these and ANALYTICS_ID_SALT are
  // set, which is what makes local development and CI silent by construction
  // with no separate feature flag to remember (FR-007).
  PRODUCT_ANALYTICS_KEY: z.string().optional(),
  PRODUCT_ANALYTICS_HOST: z.string().optional(),

  // Feature 040 — Landfall monitors its OWN infrastructure: CloudWatch alarms
  // arrive as SNS notifications on `POST /triggers/aws-sns` and become real
  // incidents inside Landfall (data-model.md §8).
  //
  // DEFAULT-OFF, and that IS the emergency stop. When false,
  // `SelfMonitoringModule.register()` mounts no controller at all — the route
  // does not exist (404), which is a stronger posture than a runtime 403 for a
  // public, unauthenticated-by-URL, incident-creating endpoint.
  SELFMON_ENABLED: z.string().default('false'),
  /** The ONE SNS topic ARN the endpoint accepts, compared by exact string
   *  equality. Empty ⇒ FAIL CLOSED (503 + audit); it never falls open. The
   *  signature alone proves only "AWS signed this", not "AWS SNS published this
   *  on OUR topic" — anyone with an AWS account can get AWS to sign their own
   *  message, so this pin is load-bearing, not defence in depth. */
  SELFMON_SNS_TOPIC_ARN: z.string().default(''),
  /** The operator's org slug — every self-monitoring incident is created here.
   *  Unset or unresolvable ⇒ 503 + audit (never 404: a 404 would leak slug
   *  existence to an unauthenticated caller). */
  SELFMON_ORG_SLUG: z.string().default(''),
  /** Pins the `SigningCertURL` host allow-list to `sns.<region>.amazonaws.com`,
   *  anchored at BOTH ends. Config-driven so tests can point it at a local stub
   *  host without weakening the production default — never a NODE_ENV bypass. */
  SELFMON_AWS_REGION: z.string().default('us-east-1'),
  /** Circuit breaker (FR-012): max NEW incidents per alarmKey per rolling 24h.
   *  Beyond it the alert is appended to the newest existing incident instead. */
  SELFMON_MAX_INCIDENTS_PER_DAY: z.coerce.number().int().default(3),
  /** US3's 15-minute reconciliation sweep. Deliberately SEPARATE from
   *  SELFMON_ENABLED so the safety net keeps running even when ingest is off. */
  SELFMON_RECONCILE_ENABLED: z.string().default('true'),

  // Issue #306 — a dev-environment-only passwordless login for the automated
  // onboarding/UX-audit routine, so it never has to handle a real password
  // from an automated context. Same "doesn't exist unless flagged on"
  // convention as SELFMON_ENABLED (040): `DevServiceLoginModule.register()`
  // mounts no controller at all unless this is exactly 'true' AND
  // NODE_ENV !== 'production' — belt-and-suspenders, never reachable in prod.
  DEV_SERVICE_LOGIN_ENABLED: z.string().default('false'),
  /** The shared secret the caller must present in `X-Service-Token`, compared
   *  by constant-time equality. Empty ⇒ FAIL CLOSED — never treated as a match. */
  DEV_SERVICE_LOGIN_TOKEN: z.string().default(''),
  /** Comma-separated allow-list of the ONLY emails this endpoint may mint a
   *  session for — cannot mint a session for an arbitrary account even in dev. */
  DEV_SERVICE_LOGIN_ALLOWED_EMAILS: z.string().default(''),

  // Feature 041: where per-tenant integration secret VALUES are stored. `aws` =
  // the secret manager the External Secrets ClusterSecretStore already targets
  // (LocalStack `secretsmanager` in dev/CI via AWS_ENDPOINT_URL, real AWS
  // Secrets Manager in prod). `memory` is TEST-ONLY and is rejected when
  // NODE_ENV=production. `vault` is accepted but not implemented in this release.
  INTEGRATION_SECRETS_BACKEND: z.enum(['aws', 'memory', 'vault']).default('aws'),
  /** Name prefix for tenant integration secrets; keeps them separable in IAM policy. */
  INTEGRATION_SECRETS_PREFIX: z.string().default('landfall/tenants'),

  // ── Feature 043: per-tenant OIDC federation ────────────────────────────────
  /** Platform-level switch for tenant IdP federation (FR-054). DEFAULT-OFF, and
   *  additionally per-organization opt-in via `TenantIdentityProvider.status`.
   *  When false, `TenantIdpModule` mounts NO controllers — the routes do not
   *  exist, which is stronger than a runtime 403 on an unauthenticated surface. */
  TENANT_IDP_ENABLED: z.string().default('false'),
  /** Allows `http://` discovery/JWKS/token URLs for LOCAL development against a
   *  plain-text stand-in provider (FR-031). Default-off, and forced to `false`
   *  whenever NODE_ENV === 'production' — see `AppConfigService.tenantIdp`. The
   *  clamp lives in the config service, NOT at the call sites, so there is
   *  exactly one place it can be got wrong. */
  TENANT_IDP_ALLOW_INSECURE: z.string().default('false'),
  /** LOCAL DEVELOPMENT ONLY. Comma-separated DNS servers (`host` or `host:port`) that
   *  domain-claim verification asks for its `_landfall-verification.<domain>` TXT record,
   *  instead of the system resolver: a laptop's own test domain (e.g. a local identity
   *  provider's `*.test` users) has no public DNS to put the record in. Ignored whenever
   *  NODE_ENV=production (the clamp is in AppConfigService): a resolver the operator points
   *  at could prove any domain. */
  DOMAIN_CLAIM_DNS_SERVERS: z.string().default(''),

  // ── specs/106-url-ssrf-boundary (epic #331): the integrations-boundary address
  // policy ────────────────────────────────────────────────────────────────────
  /** Allows `http://` (and, composed with the `AddressPolicy` tier, loopback/
   *  private/CGNAT/unique-local addresses) for admin-supplied provider URLs in
   *  LOCAL development/CI. Default-off, and forced to `false` whenever
   *  NODE_ENV === 'production' — see `AppConfigService.integrations`, the exact
   *  same clamp-in-the-config-service shape `tenantIdp.allowInsecureHttp` uses. */
  INTEGRATIONS_ALLOW_INSECURE_URL: z.string().default('false'),
  /** The per-connection "plain http to a private address" opt-in on Prometheus/Loki/
   *  Grafana/remote-source is honoured ONLY for the organizations (tenant ids,
   *  comma-separated) listed here, and ONLY to addresses inside
   *  INTEGRATIONS_PRIVATE_HTTP_CIDRS. On a multi-tenant deployment an RFC 1918
   *  address is the platform's own network, so both default to empty, which
   *  refuses the opt-in everywhere. Not clamped in production: this is the
   *  production path for the platform's own self-monitoring organization. */
  INTEGRATIONS_PRIVATE_HTTP_ORG_IDS: z.string().default(''),
  /** Comma-separated CIDRs plain http under the opt-in may reach (for example
   *  `10.0.1.60/32`). Every resolved address, on every hop, must be inside one
   *  AND be private/unique-local; loopback, link-local/metadata, CGNAT and
   *  public addresses are never allowed whatever is listed. */
  INTEGRATIONS_PRIVATE_HTTP_CIDRS: z.string().default(''),

  // Feature 118 (CXI-2): runtime selection of the ContextDriver implementation
  // (research.md R10). Default 'postgres' is byte-identical to CXI-1's own
  // compile-time-only wiring — this variable existing at all is the one
  // deliberate, justified departure from that feature's "no runtime
  // selection" stance (FR-004/FR-005). 'grpc' with an empty CXI_ENDPOINT is a
  // configuration error, not a silent fallback — see AppConfigService.contextDriver.
  CONTEXT_DRIVER: z.enum(['postgres', 'grpc']).default('postgres'),
  /** unix:///path/to/socket (the CSI CSI_ENDPOINT convention) or a documented
   *  TCP alternative. Required, and only meaningful, when CONTEXT_DRIVER=grpc. */
  CXI_ENDPOINT: z.string().default(''),

  // Feature 20260818 — GitHub source-control integration. A GitHub App is a
  // SINGLE, platform-level registration (unlike every other provider in
  // `libs/integrations`, which each store an independent per-tenant secret —
  // see specs/20260818-github-repo-integration/research.md D2): one App ID +
  // private key signs JWTs and mints short-lived (~1h), per-installation
  // access tokens on demand; `installationId` is the only tenant-identifying
  // value, and it is not itself a credential. Empty ⇒ the `github`
  // IntegrationAdapter/SourcePlugin/webhook route are not usable (adapter
  // `verify()` fails closed; `GithubModule` does not mount the webhook
  // controller) — same "absence is the kill switch" posture as SELFMON_ENABLED.
  GITHUB_APP_ID: z.string().default(''),
  /** PEM-encoded App private key. Never logged, never returned by any read API. */
  GITHUB_APP_PRIVATE_KEY: z.string().default(''),
  /** The App's single webhook signing secret (GitHub sends one `X-Hub-Signature-256`
   *  per delivery, verified against this — never a per-tenant secret; research D8). */
  GITHUB_APP_WEBHOOK_SECRET: z.string().default(''),
  /** Public slug GitHub redirects to after an App install
   *  (`https://github.com/apps/<slug>/installations/new`). */
  GITHUB_APP_SLUG: z.string().default(''),

  // ── 20260825-service-extraction-roadmap: per-story kill switches ──────────
  // Every switch defaults to TODAY'S behavior; the extracted topology is an
  // explicit opt-in per environment (spec FR-013, research R6). Rollback is a
  // config change + restart, never an image rebuild (SC-008).

  /** Which background roles THIS process runs (research R2). Three-valued on
   *  purpose: UNSET (undefined) = legacy — relay and sweeps run in-process
   *  wherever their modules load, exactly as before this feature existed;
   *  'none' = run no background roles (core-api after cutover); a comma list
   *  of `diagnosis`/`relay`/`sweeps` = run exactly those (the worker
   *  entrypoint). `.optional()` rather than a default: an empty-string default
   *  would erase the load-bearing unset-vs-'none' distinction. */
  BACKGROUND_ROLES: z.string().optional(),

  /** US1: where a diagnosis run executes. 'inline' (default) is byte-identical
   *  to today — DiagnosisLauncher calls startRun in-process. 'queue' enqueues
   *  a `diagnosis-run:` DomainEvent for the worker's durable JetStream
   *  consumer (contracts/diagnosis-job.md). Enqueue failure falls back inline
   *  rather than dropping a run (spec edge case). */
  DIAGNOSIS_EXECUTION: z.enum(['inline', 'queue']).default('inline'),

  /** US3: where the Socket.IO gateway lives. 'local' (default) mounts
   *  RealtimeGateway in core-api exactly as today. 'remote' mounts NO gateway
   *  in core-api — RealtimePublisher publishes through the Socket.IO Redis
   *  emitter instead, and the realtime-gateway entrypoint serves the
   *  namespace (contracts/realtime-emitter.md). The SPA wire contract is
   *  identical either way. */
  REALTIME_MODE: z.enum(['local', 'remote']).default('local'),

  /** US5: mounts the artifact grant/finalize routes (presigned direct upload,
   *  contracts/artifact-grants.md). Default OFF and the routes do not exist at
   *  all when off — the SELFMON_ENABLED posture. The CLI/edge base64 path is
   *  unaffected by this flag in either state. */
  ARTIFACT_DIRECT_UPLOAD_ENABLED: z.string().default('false'),

  // ── Pluggable core selectors (specs/20260906-202137-pluggable-core, contracts/config-selectors.md) ──
  // One validated enum per port. Every default reproduces pre-feature behaviour, so a deployment
  // with no configuration change is unaffected. Companion settings that are only meaningful for
  // one value are validated by the port's resolver (the CXI_ENDPOINT rule above), not here.
  // `memory` values are test-only and refuse to construct when NODE_ENV=production.

  /** Phase 0 — mail delivery. `smtp` = today's nodemailer transport over SMTP_*. */
  MAIL_TRANSPORT: z.enum(['smtp', 'memory']).default('smtp'),

  /** Phase 0 — the investigator's model provider. Replaces the raw LANDFALL_AGENT_PROVIDER
   *  reads (research R3/R5). Unset ⇒ the legacy LANDFALL_AGENT_PROVIDER value ⇒ `ollama`;
   *  see AppConfigService.modelProvider for the alias rule (both set and different fails). */
  MODEL_PROVIDER: z
    .enum(['ollama', 'bedrock', 'anthropic', 'openai-compatible', 'memory'])
    .optional(),
  /** Legacy alias of MODEL_PROVIDER, accepted for one release. */
  LANDFALL_AGENT_PROVIDER: z.string().optional(),
  OLLAMA_BASE_URL: z.string().default('http://localhost:11434/v1'),
  OLLAMA_MODEL: z.string().default('qwen3-coder:30b'),
  BEDROCK_MODEL_ID: z.string().default('amazon.nova-lite-v1:0'),
  ANTHROPIC_API_KEY: z.string().default(''),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-5'),
  OPENAI_COMPAT_BASE_URL: z.string().default(''),
  OPENAI_COMPAT_API_KEY: z.string().default(''),
  OPENAI_COMPAT_MODEL: z.string().default(''),

  /** Phase 0 — billing provider port. `stripe` = today's StripeService; no behaviour changes
   *  (billing work is frozen by standing directive; this is a port only). */
  BILLING_PROVIDER: z.enum(['stripe', 'memory']).default('stripe'),

  /** Phase 0 — companions for INTEGRATION_SECRETS_BACKEND=vault (OpenBao or Vault, KV v2). */
  VAULT_ADDR: z.string().default(''),
  VAULT_TOKEN: z.string().default(''),
  VAULT_KV_MOUNT: z.string().default('secret'),

  /** Phase 1 — key-value store, distributed lock and pub/sub (libs/kv). `redis` = today's
   *  ioredis clients over REDIS_URL, now one shared client per process. */
  KV_STORE: z.enum(['redis', 'memory']).default('redis'),
  /** Phase 1 — the domain event bus. `nats` = today's JetStream bus over NATS_URL. */
  EVENT_BUS: z.enum(['nats', 'memory']).default('nats'),
  /** Phase 1 — where widget code runs. `inprocess` = today's PanelHost inside core-api;
   *  `sandbox-worker` = the separate sandbox-worker process over HTTP. */
  WIDGET_EXECUTOR: z.enum(['inprocess', 'sandbox-worker', 'memory']).default('inprocess'),
  /** Companions for WIDGET_EXECUTOR=sandbox-worker: the worker's base URL and the shared
   *  bearer token core-api presents on /sandbox/publish and /sandbox/render. */
  SANDBOX_WORKER_URL: z.string().default(''),
  SANDBOX_WORKER_TOKEN: z.string().default(''),
  /** Read by the sandbox-worker process: where its capability-token data proxy fetches
   *  widget data (previously a raw process.env read in sandbox.service.ts). */
  WIDGET_DATA_ENDPOINT: z.string().default('http://localhost:3000/widget-data'),

  /** Phase 2 — organization memory (the "second brain") store and retriever. `postgres` =
   *  today's pgvector-backed repository; `zep` = Zep Cloud (Graphiti temporal graph) and
   *  requires ZEP_API_KEY; `memory` is test-only. */
  ORG_MEMORY_BACKEND: z.enum(['postgres', 'memory', 'zep']).default('postgres'),
  ZEP_API_KEY: z.string().default(''),

  /** specs/20261002-second-brain-learning-cycle (FR-027). Whether the
   *  organization memory learns from an incident when it is resolved. On by
   *  default: learning is autonomous, with no accept step, and a person
   *  corrects afterwards (operator decision 2026-10-02, which reverses the
   *  propose-then-accept rule of 2026-09-21). `'false'` turns the pass off for
   *  the deployment; nothing is learned and nothing is proposed. */
  ORG_LEARNING_ENABLED: z.string().default('true'),
  /** Whether the pass drafts with the investigator's model (`'true'`), or only
   *  ever stores the admitted findings as stated (`'false'`). Separate from
   *  the switch above so a deployment can keep learning with no model in the
   *  loop. The deterministic path is also what a failed or timed-out model
   *  call falls back to, and what MODEL_PROVIDER=memory always uses. */
  ORG_LEARNING_USE_MODEL: z.string().default('true'),
  /** The largest cosine distance at which the host treats a new lesson as the
   *  same as an existing one about the same subject, when the model named no
   *  relation between them (review round 2026-10-02, L3). A number in (0, 1];
   *  smaller is stricter. A matched lesson corroborates the existing one
   *  instead of becoming a second entry beside it. */
  ORG_LEARNING_MERGE_DISTANCE: z
    .string()
    .default('0.25')
    .transform((raw, ctx) => {
      const n = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(n) || n <= 0 || n > 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'ORG_LEARNING_MERGE_DISTANCE must be a number greater than 0 and at most 1' });
        return z.NEVER;
      }
      return n;
    }),
  /** How long the pass waits for the model's single turn before it falls back.
   *  Milliseconds, a positive integer. */
  ORG_LEARNING_MODEL_TIMEOUT_MS: z
    .string()
    .default('120000')
    .transform((raw, ctx) => {
      const n = Number(raw);
      if (!/^\d+$/.test(raw.trim()) || !Number.isFinite(n) || n <= 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'ORG_LEARNING_MODEL_TIMEOUT_MS must be a positive integer (ms)' });
        return z.NEVER;
      }
      return n;
    }),

  /** Phase 2 — the process-level default on-call provider; a tenant's configured
   *  integration overrides it per request. `pagerduty` = today's only provider. */
  ONCALL_PROVIDER: z.enum(['pagerduty', 'memory']).default('pagerduty'),

  /** Phase 3 — fine-grained authorization engine. `openfga` = today's OpenFgaService. */
  AUTHORIZER: z.enum(['openfga', 'memory']).default('openfga'),
  /** Phase 3 — the hash-chained audit trail's primary sink, plus optional fan-out sinks
   *  (comma list; today only `memory` exists as a secondary). */
  AUDIT_SINK: z.enum(['postgres', 'memory']).default('postgres'),
  AUDIT_SINK_FANOUT: z.string().default(''),
  /** Phase 3 — OpenFeature provider. `builtin` = plan entitlements + env booleans, today's
   *  behaviour; `flagd` requires FLAGD_HOST (evaluation only, not run in CI). */
  FEATURE_FLAGS_PROVIDER: z.enum(['builtin', 'flagd']).default('builtin'),
  FLAGD_HOST: z.string().default(''),
  FLAGD_PORT: z.coerce.number().int().default(8013),
  /** Phase 3 — workflow runner. `steps` = today's config-driven step runner. */
  WORKFLOW_RUNNER: z.enum(['steps', 'memory']).default('steps'),

  // ---- specs/20261010-cost-guardrails: AI spend limits ---------------------------------------
  // Deliberately plain optional strings, NOT validated here. Every other variable in this schema
  // fails the boot on a bad value; these must not: an SSM typo in a cost limit would crash-loop
  // production. `@landfall/ai-guardrails` parses them tolerantly (a value it cannot read becomes the
  // safe default) and `aiLimitProblems` reports which ones it could not read, so the operator is told
  // at startup. The same names are SSM parameters in deploy/aws/modules/ai_guardrails.
  AI_ENABLED: z.string().optional(),
  AI_REQUIRE_VERIFIED_EMAIL_SINCE: z.string().optional(),
  AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: z.string().optional(),
  AI_CHAT_REPLIES_PER_ORG_PER_DAY: z.string().optional(),
  AI_LEARNING_PASSES_PER_ORG_PER_DAY: z.string().optional(),
  AI_ARCH_INGESTS_PER_ORG_PER_DAY: z.string().optional(),
  AI_EMBEDDING_CALLS_PER_ORG_PER_DAY: z.string().optional(),
  AI_INCIDENTS_PER_ORG_PER_DAY: z.string().optional(),
  WIDGET_BUILDS_PER_ORG_PER_DAY: z.string().optional(),
  INVITES_MAX_PER_ORG_PER_DAY: z.string().optional(),
  AI_DIAGNOSIS_RUNS_PER_INCIDENT: z.string().optional(),
  AI_DIAGNOSIS_COOLDOWN_SECONDS: z.string().optional(),
  ARTIFACTS_MAX_PER_ORG: z.string().optional(),
  ARTIFACTS_MAX_BYTES_PER_ORG: z.string().optional(),
  ORGS_MAX_PER_USER: z.string().optional(),
  AI_AGENT_MAX_MODEL_CALLS: z.string().optional(),
  AI_AGENT_MAX_TOOL_CALLS: z.string().optional(),
  AI_AGENT_MAX_INPUT_TOKENS: z.string().optional(),
  AI_BEDROCK_RPM_BUDGET: z.string().optional(),
  AI_BEDROCK_ORG_RPM_MAX: z.string().optional(),
  AI_BEDROCK_RPM_MAX_WAIT_MS: z.string().optional(),
  SIGNUP_MAX_PER_IP_PER_DAY: z.string().optional(),
  SIGNUP_MAX_PER_EMAIL_PER_HOUR: z.string().optional(),
  SIGNUP_BLOCKED_EMAIL_DOMAINS: z.string().optional(),
  /** Cloudflare Turnstile secret key. Empty or unset leaves the registration check OFF. */
  TURNSTILE_SECRET_KEY: z.string().optional(),
  /** Optional JSON override of the price table the AI usage report estimates cost with. */
  AI_PRICE_TABLE_JSON: z.string().optional(),
});

/** Fully parsed + validated configuration shape. */
export type AppConfig = z.infer<typeof configSchema>;

/**
 * Fails boot on AWS when the process would sign sessions with the key in this
 * file. The default exists so local dev and tests run with no setup; if the
 * variable goes missing on a real deployment, the schema default fills it in
 * silently and every session is signed with a value anyone can read here.
 *
 * Only `DEPLOY_ENV` (set on AWS, where every container reads the same `.env`)
 * fails boot. Elsewhere `NODE_ENV=production` also covers processes that never
 * sign a session (sandbox-worker on Fly has no reason to hold the key), so
 * those are refused at the point of use instead, in
 * `AppConfigService.authSessionSecret`.
 */
function assertDeployedSecrets(config: AppConfig): string[] {
  if (config.DEPLOY_ENV.trim() === '') return [];
  if (isUnsafeSessionSecret(config.AUTH_SESSION_SECRET)) {
    return [
      'AUTH_SESSION_SECRET: must be set to a real secret on a deployed environment ' +
        '(it is empty or still the development default)',
    ];
  }
  return [];
}

/**
 * Validates and coerces a raw environment record (typically `process.env`).
 *
 * Passed to `ConfigModule.forRoot({ validate })`. Throws an error listing every
 * missing/invalid variable when parsing fails.
 */
export function validate(config: Record<string, unknown>): AppConfig {
  const result = configSchema.safeParse(config);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  const deployedIssues = assertDeployedSecrets(result.data);
  if (deployedIssues.length > 0) {
    throw new Error(
      `Invalid environment configuration:\n${deployedIssues.map((i) => `  - ${i}`).join('\n')}`,
    );
  }

  return result.data;
}
