import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isUnsafeSessionSecret, type AppConfig } from './config.schema';

/**
 * Typed accessor over the validated Landfall environment configuration.
 *
 * Wraps the underlying `@nestjs/config` {@link ConfigService}, whose store is
 * populated from the zod-validated `process.env` (see `AppConfigModule`).
 */
/** The background roles a process can own (pluggable-core T003; was an inline union). */
export type BackgroundRole = 'diagnosis' | 'relay' | 'sweeps' | 'reactors';

@Injectable()
export class AppConfigService {
  /** Whether the unsafe-session-secret error has been logged in this process. */
  private static unsafeSessionSecretLogged = false;

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  private get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.config.get(key, { infer: true });
  }

  get nodeEnv(): string {
    return this.get('NODE_ENV');
  }

  get databaseUrl(): string {
    return this.get('DATABASE_URL');
  }

  get redisUrl(): string {
    return this.get('REDIS_URL');
  }

  get natsUrl(): string {
    return this.get('NATS_URL');
  }

  get keycloak(): {
    url: string;
    realm: string;
    clientId: string;
    clientSecret: string;
    cliClientId: string;
  } {
    return {
      url: this.get('KEYCLOAK_URL'),
      realm: this.get('KEYCLOAK_REALM'),
      clientId: this.get('KEYCLOAK_CLIENT_ID'),
      clientSecret: this.get('KEYCLOAK_CLIENT_SECRET'),
      cliClientId: this.get('KEYCLOAK_CLI_CLIENT_ID'),
    };
  }

  get openfgaApiUrl(): string {
    return this.get('OPENFGA_API_URL');
  }

  get stripe(): { apiBase: string; secretKey: string; webhookSecret: string } {
    return {
      apiBase: this.get('STRIPE_API_BASE'),
      secretKey: this.get('STRIPE_SECRET_KEY'),
      webhookSecret: this.get('STRIPE_WEBHOOK_SECRET'),
    };
  }

  get smtp(): { host: string; port: number; user: string; password: string } {
    return {
      host: this.get('SMTP_HOST'),
      port: this.get('SMTP_PORT'),
      user: this.get('SMTP_USER'),
      password: this.get('SMTP_PASSWORD'),
    };
  }

  /** OTLP/HTTP collector base endpoint; traces are exported to `${url}/v1/traces`. */
  get otelExporterOtlpEndpoint(): string {
    return this.get('OTEL_EXPORTER_OTLP_ENDPOINT');
  }

  /** Hardening pass (issue #166). Whether the OpenTelemetry SDK is disabled entirely. */
  get otelSdkDisabled(): boolean {
    return this.get('OTEL_SDK_DISABLED') === 'true';
  }

  /** Hardening pass (issue #166). `telemetry.ts` distinguishes only `'none'` from
   *  everything else — see the schema comment for why `'otlp'` is the sole other
   *  member. */
  get otelTracesExporter(): 'otlp' | 'none' {
    return this.get('OTEL_TRACES_EXPORTER');
  }

  /** 20260824-otel-collector (FR-003a): CORRECTED — `'otlp,prometheus'` now has a real
   *  functional effect in `telemetry.ts` (research.md R7). See `config.schema.ts`'s own comment
   *  on `OTEL_METRICS_EXPORTER` for the mechanism. */
  get otelMetricsExporter(): 'otlp' | 'none' | 'otlp,prometheus' {
    return this.get('OTEL_METRICS_EXPORTER');
  }

  /** Whether structured log records are also exported as OTel logs (`telemetry.ts`). */
  get otelLogsExporter(): 'otlp' | 'none' {
    return this.get('OTEL_LOGS_EXPORTER');
  }

  /**
   * Hardening pass (issue #166). Deliberately optional — `core-api` and
   * `sandbox-worker` disagree on their own historical default (3001 vs 3005), so
   * each `main.ts` keeps its own literal fallback rather than the schema
   * supplying one. This accessor's only job is to let a malformed value fail
   * validation at boot instead of reaching `app.listen()` unchecked.
   */
  get port(): number | undefined {
    return this.get('PORT');
  }

  get publicBaseUrl(): string {
    return this.get('PUBLIC_BASE_URL');
  }

  get webBaseUrl(): string {
    return this.get('WEB_BASE_URL');
  }

  /** specs/20261003-020000-k8s-cluster-agent: the API URL a cluster agent dials; '' = derive from the request. */
  get clusterAgentApiUrl(): string {
    return this.get('CLUSTER_AGENT_API_URL').trim().replace(/\/+$/, '');
  }

  /** Extra web origins CORS must also allow, beyond `webBaseUrl`/`publicBaseUrl`
   *  (e.g. a second CloudFront alias for the same deployed SPA) — see
   *  `ADDITIONAL_CORS_ORIGINS`'s own schema comment. Comma-separated; blank
   *  entries (from a trailing comma or an unset/empty value) are dropped. */
  get additionalCorsOrigins(): string[] {
    return this.get('ADDITIONAL_CORS_ORIGINS')
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
  }

  /** Whether a newly triggered incident auto-starts the Diagnosis Agent (feature 014/015). */
  get diagnosisAutostart(): boolean {
    return this.get('DIAGNOSIS_AUTOSTART') === 'true';
  }

  /** Diagnosis agent data source (022): 'scenario' fixture or 'live' signals plugins. */
  get diagnosisDataSource(): 'scenario' | 'live' {
    return this.get('DIAGNOSIS_DATA_SOURCE');
  }

  /** Feature 026: chat-reactive agent settings. */
  get chatReaction(): {
    enabled: boolean;
    maxPerMin: number;
    mention: string;
    alwaysReply: boolean;
    /** specs/20260921-101054-war-room-chat-context (FR-021): the fleet fallback
     * grace a non-directed question waits for a human answer, in ms. The
     * organization's `chatQuestionGraceMs` governance setting overrides it. */
    questionGraceMs: number;
  } {
    // 2026-09-21 reversal (research R7): opt-IN now, so only the literal
    // 'true' enables answer-everything; the schema default is 'false'.
    const alwaysReplyRaw = this.get('CHAT_REACTION_ALWAYS_REPLY');
    const grace = Number(this.get('CHAT_REACTION_QUESTION_GRACE_MS'));
    return {
      enabled: this.get('CHAT_REACTION_ENABLED') === 'true',
      maxPerMin: this.get('CHAT_REACTION_MAX_PER_MIN'),
      mention: this.get('CHAT_AGENT_MENTION'),
      alwaysReply: String(alwaysReplyRaw ?? 'false') === 'true',
      questionGraceMs: Number.isFinite(grace) && grace >= 0 ? grace : 20_000,
    };
  }

  /** Feature 029: context-vetting quarantine quorum (net threshold + distinct-voter minimum). */
  get vetting(): { threshold: number; minVoters: number } {
    return {
      threshold: this.get('VETTING_QUARANTINE_THRESHOLD'),
      minVoters: this.get('VETTING_MIN_VOTERS'),
    };
  }

  /**
   * Feature 034: the product-level admission-gate kill switch. Shipped
   * DEFAULT-OFF (034 FR-037); DEFAULT-ON since Main-Context Governance FR-027
   * (`config.schema.ts`). The effective per-tenant gate is
   * `this.admissionGateEnabled AND` the tenant's admission-policy mode — see
   * AdmissionGateService.effectiveGate().
   */
  get admissionGateEnabled(): boolean {
    return this.get('ADMISSION_GATE_ENABLED') === 'true';
  }

  /** Local comms-egress webhook URL (feature 016). Empty = use the dry-run simulation adapter. */
  get commsWebhookUrl(): string {
    return this.get('COMMS_WEBHOOK_URL');
  }

  /** Feature 028: whether the on-call Slack-channel mirror reacts to status changes. */
  get oncallMirrorEnabled(): boolean {
    return this.get('ONCALL_MIRROR_ENABLED') === 'true';
  }

  /** Handoff brief: whether the catch-up brief may be sent automatically (kill switch; default on). */
  get catchUpAutoSend(): boolean {
    // Off only for an explicit negative, so an unset value (a hand-built config)
    // reads as the shipped default, on.
    return !['false', '0', 'off', 'no'].includes(String(this.get('CATCH_UP_AUTO_SEND') ?? '').trim().toLowerCase());
  }

  /** Routing and automatic paging: the platform off switch (default on; off only for an explicit negative). */
  get autoPageEnabled(): boolean {
    return !['false', '0', 'off', 'no'].includes(String(this.get('AUTO_PAGE_ENABLED') ?? '').trim().toLowerCase());
  }

  /** Automatic paging rounds allowed per organization per window. */
  get autoPageMaxRounds(): number {
    const n = Number(this.get('AUTO_PAGE_MAX_ROUNDS'));
    return Number.isFinite(n) && n >= 0 ? n : 10;
  }

  /** The cap's window, in minutes. */
  get autoPageWindowMinutes(): number {
    const n = Number(this.get('AUTO_PAGE_WINDOW_MINUTES'));
    return Number.isFinite(n) && n >= 1 ? n : 10;
  }

  /** Feature 028: max channel-mirror refreshes per incident per minute. */
  get oncallMirrorMaxPerMin(): number {
    return this.get('ONCALL_MIRROR_MAX_PER_MIN');
  }

  /** Feature 019c: seed a newly created org with demo incidents (dashboard explorable on day one). */
  get seedDemoIncidents(): boolean {
    return this.get('SEED_DEMO_INCIDENTS') === 'true';
  }

  /** Feature 036: seed a newly created org with the ONE first-run guided demo (dual-connection wizard). */
  get firstRunDemoEnabled(): boolean {
    return this.get('FIRST_RUN_DEMO_ENABLED') === 'true';
  }

  /**
   * Demo sandbox (specs/20261002-124029-practice-rooms): whether the feature is on
   * for one organization. `PRACTICE_ENABLED` is `off` (the default, and what any
   * blank value reads as), `all`, or a comma-separated list of organization slugs.
   * A slug matches exactly, ignoring case and surrounding spaces.
   */
  practiceEnabledFor(slug: string): boolean {
    const wanted = (slug ?? '').trim().toLowerCase();
    if (!wanted) return false;
    const entries = this.practiceEnabledEntries();
    if (entries.length === 1 && entries[0] === 'all') return true;
    return entries.includes(wanted);
  }

  /** Whether the Demo sandbox is on for anybody at all in this deployment. */
  get practiceEnabledAnywhere(): boolean {
    return this.practiceEnabledEntries().length > 0;
  }

  /** `PRACTICE_ENABLED` as its entries; empty when the feature is off. */
  private practiceEnabledEntries(): string[] {
    const entries = (this.get('PRACTICE_ENABLED') ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0);
    return entries.length === 1 && entries[0] === 'off' ? [] : entries;
  }

  /** How many demo runs may be in progress across every organization at once. */
  get practiceMaxConcurrent(): number {
    return this.get('PRACTICE_MAX_CONCURRENT') ?? 1;
  }

  /**
   * Where the SERVER reaches the demo sandbox to build and tick a run. Falls back
   * to the public sandbox address ({@link demoSandbox}) when unset. People, and the
   * room's own data source, always use the public address: this one is deployment
   * configuration, never stored on a connection.
   */
  get practiceEngineEndpoint(): string {
    return (this.get('PRACTICE_ENGINE_ENDPOINT_URL') ?? '').trim() || this.get('DEMO_AWS_ENDPOINT_URL');
  }

  /**
   * Feature 036's hosted, publicly-reachable LocalStack demo sandbox — where it
   * IS, plus the dummy credentials LocalStack accepts from anyone.
   *
   * Feature 046 renamed this from `demoAws` and narrowed what it is for, and the
   * rename is the point rather than cosmetic. `demoAws` was a SECOND CREDENTIAL
   * SOURCE ON THE READ PATH: a parallel registry the telemetry path chose between
   * per incident, which FR-016/SC-006 delete outright ("no reference to
   * `config.demoAws` anywhere in the tree").
   *
   * What remains is platform configuration describing an endpoint. It is read at
   * exactly one moment — organization creation — and COPIED INTO that
   * organization's ordinary AWS integration connection (FR-013), which the
   * administrator can then edit or replace like any other. Nothing on any read
   * path consults it, so the guided demo needs no branch anywhere: it is simply an
   * organization whose AWS connection happens to point at the sandbox.
   *
   * FR-029 explicitly preserves SSM's role for platform configuration; what it
   * forbids is customer cloud credentials living there.
   */
  get demoSandbox(): {
    endpoint: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
  } {
    return {
      endpoint: this.get('DEMO_AWS_ENDPOINT_URL'),
      region: this.get('DEMO_AWS_REGION'),
      accessKeyId: this.get('DEMO_AWS_ACCESS_KEY_ID'),
      secretAccessKey: this.get('DEMO_AWS_SECRET_ACCESS_KEY'),
    };
  }

  /**
   * Feature 046 (FR-030): the key that signs a widget's ephemeral capability
   * token. Empty by default and NOT defaulted to anything guessable —
   * `WidgetTokenService` refuses to construct on an empty secret.
   */
  get widgetTokenSecret(): string {
    return this.get('WIDGET_TOKEN_SECRET') ?? '';
  }

  /**
   * Feature 042 (superseding 030): the hosted manager connector.
   *
   * `enabled` gates whether the internet-facing endpoint + its OAuth
   * authorization server are mounted at all (default OFF — and that is the
   * documented kill switch, FR-039). `tokenSecret` signs the connector's own
   * access tokens and is validated by {@link assertMcpGatewayConfig}.
   */
  get mcpGateway(): {
    enabled: boolean;
    mobileClientId: string;
    rateLimit: number;
    tokenSecret: string;
    accessTokenTtlSeconds: number;
    refreshTokenTtlSeconds: number;
    dcrEnabled: boolean;
    dcrMaxClients: number;
    chatgptCompat: boolean;
  } {
    return {
      enabled: this.get('MCP_GATEWAY_ENABLED') === 'true',
      mobileClientId: this.get('MCP_MOBILE_CLIENT_ID'),
      rateLimit: this.get('MCP_GATEWAY_RATE_LIMIT'),
      tokenSecret: this.get('MCP_TOKEN_SECRET') ?? '',
      accessTokenTtlSeconds: this.get('MCP_ACCESS_TOKEN_TTL'),
      refreshTokenTtlSeconds: this.get('MCP_REFRESH_TOKEN_TTL'),
      dcrEnabled: this.get('MCP_DCR_ENABLED') === 'true',
      dcrMaxClients: this.get('MCP_DCR_MAX_CLIENTS'),
      chatgptCompat: this.get('MCP_CHATGPT_COMPAT') === 'true',
    };
  }

  /**
   * ⚠️ FAIL STARTUP rather than run the connector with a mergeable credential
   * family (feature 042, contracts/oauth.md §5).
   *
   * Two failure modes, and BOTH must abort the boot:
   *
   *   • `MCP_TOKEN_SECRET` absent — the connector would have no key of its own,
   *     and any fallback would necessarily be the session key.
   *   • `MCP_TOKEN_SECRET === AUTH_SESSION_SECRET` — the two token families
   *     would then be separated by their audience claim ALONE. The whole point
   *     of the design is that two independent mechanisms hold, so that neither a
   *     code change nor a key mix-up alone can turn a connector credential into
   *     a platform session. An operator copying one secret into both variables
   *     is exactly the mix-up this catches, and it is silent otherwise.
   *
   * This is enforcement, not validation hygiene: without it, one consent tap on
   * a self-registered client on a public endpoint becomes full API access.
   */
  assertMcpGatewayConfig(): void {
    if (this.get('MCP_GATEWAY_ENABLED') !== 'true') return;
    const secret = (this.get('MCP_TOKEN_SECRET') ?? '').trim();
    if (secret === '') {
      throw new Error(
        'MCP_GATEWAY_ENABLED=true requires MCP_TOKEN_SECRET. The connector must sign its ' +
          'credentials with a key of its own, distinct from the session key.',
      );
    }
    if (secret === this.get('AUTH_SESSION_SECRET').trim()) {
      throw new Error(
        'MCP_TOKEN_SECRET must differ from AUTH_SESSION_SECRET. Sharing the key would leave the ' +
          'connector credential and the platform session separated by their audience claim alone.',
      );
    }
  }

  /**
   * Feature 040: Landfall monitoring its own infrastructure (data-model.md §8).
   *
   * `enabled` gates whether the public `POST /triggers/aws-sns` endpoint is
   * mounted at ALL (default OFF — when false the route does not exist, and that
   * is the documented emergency stop). `topicArn` is the single ARN accepted by
   * exact string equality; an empty value makes the endpoint fail CLOSED with a
   * 503 rather than fall open. `orgSlug` is the operator's org that owns every
   * self-monitoring incident. `region` pins the anchored `SigningCertURL` host
   * allow-list. `maxIncidentsPerDay` is FR-012's circuit breaker.
   * `reconcileEnabled` gates US3's sweep independently of ingest.
   */
  get selfMonitoring(): {
    enabled: boolean;
    topicArn: string;
    orgSlug: string;
    region: string;
    maxIncidentsPerDay: number;
    reconcileEnabled: boolean;
  } {
    return {
      enabled: this.get('SELFMON_ENABLED') === 'true',
      topicArn: this.get('SELFMON_SNS_TOPIC_ARN'),
      orgSlug: this.get('SELFMON_ORG_SLUG'),
      region: this.get('SELFMON_AWS_REGION'),
      maxIncidentsPerDay: this.get('SELFMON_MAX_INCIDENTS_PER_DAY'),
      reconcileEnabled: this.get('SELFMON_RECONCILE_ENABLED') === 'true',
    };
  }

  /**
   * Issue #306: the dev-only passwordless service-login used by the automated
   * UX-audit routine. `enabled` mirrors `DEV_SERVICE_LOGIN_ENABLED` alone —
   * the NODE_ENV!=='production' half of the gate lives in
   * `DevServiceLoginModule.register()`, since that decides whether the module
   * exists at all rather than something a request-time check can undo.
   * `allowedEmails` is lower-cased so the guard's comparison is
   * case-insensitive without depending on Postgres citext semantics.
   */
  get devServiceLogin(): { enabled: boolean; token: string; allowedEmails: string[] } {
    return {
      enabled: this.get('DEV_SERVICE_LOGIN_ENABLED') === 'true',
      token: this.get('DEV_SERVICE_LOGIN_TOKEN'),
      allowedEmails: this.get('DEV_SERVICE_LOGIN_ALLOWED_EMAILS')
        .split(',')
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email.length > 0),
    };
  }

  /**
   * Secret used to sign/verify the short-lived native onboarding session JWT
   * (app-level magic-link path). Distinct from Keycloak enterprise SSO.
   */
  get authSessionSecret(): string {
    const secret = this.get('AUTH_SESSION_SECRET');
    // Refuse to sign or verify with the development key in production, rather
    // than issue sessions anyone could forge. On AWS `validate()` already
    // failed boot for this; this covers Fly/Helm, where only the processes
    // that actually use the key should be affected.
    if (this.get('NODE_ENV') === 'production' && isUnsafeSessionSecret(secret)) {
      const message =
        'AUTH_SESSION_SECRET is empty or still the development default; set a real secret ' +
        'before this process signs or verifies sessions';
      // Logged at error level, once: callers such as SessionAuthGuard turn the
      // throw into a plain 401, so without this the only symptom is that every
      // sign-in fails (Keycloak tokens included, since the key is read before
      // the verifier picks a branch). Failing closed is intended.
      if (!AppConfigService.unsafeSessionSecretLogged) {
        AppConfigService.unsafeSessionSecretLogged = true;
        new Logger(AppConfigService.name).error(message);
      }
      throw new Error(message);
    }
    return secret;
  }

  /**
   * Feature 104: the CLI browser-handoff session's refresh-token lifetime,
   * seconds (sliding). Byte-identical default to `mcpGateway.refreshTokenTtlSeconds`.
   */
  get cliRefreshTokenTtlSeconds(): number {
    return this.get('CLI_REFRESH_TOKEN_TTL');
  }

  /** How long a just-replaced refresh token is still accepted as a retry. */
  get cliRefreshReuseGraceSeconds(): number {
    return this.get('CLI_REFRESH_REUSE_GRACE_SECONDS');
  }

  /**
   * AWS access config for the read-only telemetry adapters (feature 002).
   * `endpoint` targets LocalStack locally/CI (never production AWS); the
   * credentials are LocalStack's dummy `test`/`test` in dev.
   */
  get aws(): {
    /** Unset ⇒ real AWS. Only set to target a compatible endpoint (LocalStack). */
    endpoint?: string;
    region: string;
    /** Unset ⇒ the SDK's default credential chain (e.g. the instance IAM role). */
    accessKeyId?: string;
    secretAccessKey?: string;
  } {
    return {
      endpoint: this.get('AWS_ENDPOINT_URL'),
      region: this.get('AWS_REGION'),
      accessKeyId: this.get('AWS_ACCESS_KEY_ID'),
      secretAccessKey: this.get('AWS_SECRET_ACCESS_KEY'),
    };
  }

  /**
   * `config.aws` shaped for an AWS SDK v3 client constructor: the endpoint and
   * credentials are OMITTED rather than passed as `undefined`, because passing
   * an explicit `credentials: { accessKeyId: undefined }` defeats the default
   * credential chain instead of deferring to it.
   */
  get awsClientConfig(): {
    region: string;
    endpoint?: string;
    credentials?: { accessKeyId: string; secretAccessKey: string };
  } {
    const { endpoint, region, accessKeyId, secretAccessKey } = this.aws;
    return {
      region,
      ...(endpoint ? { endpoint } : {}),
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    };
  }

  /**
   * Shared-artifacts object store (feature 025). `bucket` is the single S3
   * bucket for artifact bytes (tenancy/incident scoping is by key prefix);
   * `maxBytes` caps a single upload (server-enforced, deny-by-default policy).
   * The S3 endpoint/region/creds come from {@link aws} (LocalStack in dev/CI).
   */
  get artifacts(): { bucket: string; maxBytes: number } {
    return {
      bucket: this.get('ARTIFACTS_BUCKET'),
      maxBytes: this.get('MAX_ARTIFACT_BYTES'),
    };
  }

  /**
   * Audio recording egress + retention for voice (feature 051). `enabled`
   * mirrors `SELFMON_ENABLED`'s posture: default OFF, and the module-level
   * registration check reads `process.env.VOICE_AUDIO_ENABLED` directly
   * (module metadata is computed before DI exists) — this getter is for
   * ordinary injectable services (the sweep, the recording service) that run
   * after the DI container is built. Audio bytes reuse `artifacts.bucket`
   * under a distinct key prefix; there is no separate bucket setting.
   */
  /**
   * Which media transport and speech engine the voice room uses (2026-09-14).
   * Defaults are the simulated token and the mock engine; a real provider is
   * an explicit choice in config. The token pair and the STT key are read
   * here, never by the adapters themselves, so the one place a credential
   * enters the voice path is this getter.
   */
  get voiceProviders(): {
    media: {
      provider: 'simulated' | 'livekit';
      url?: string;
      /** Server-to-server LiveKit API base (LIVEKIT_API_URL, else `url`). */
      apiUrl?: string;
      apiKey?: string;
      apiSecret?: string;
      /** The role Egress assumes via STS to write recordings to S3 — no
       * stored key/secret in production (see config.schema.ts's comment). */
      egressS3RoleArn?: string;
    };
    stt: { provider: 'mock' | 'openai-compatible'; url?: string; apiKey?: string; model: string };
  } {
    return {
      media: {
        provider: this.get('VOICE_MEDIA_PROVIDER'),
        url: this.get('LIVEKIT_URL'),
        apiUrl: this.get('LIVEKIT_API_URL') || this.get('LIVEKIT_URL'),
        apiKey: this.get('LIVEKIT_API_KEY'),
        apiSecret: this.get('LIVEKIT_API_SECRET'),
        egressS3RoleArn: this.get('LIVEKIT_EGRESS_S3_ROLE_ARN'),
      },
      stt: {
        provider: this.get('VOICE_STT_PROVIDER'),
        url: this.get('VOICE_STT_URL'),
        apiKey: this.get('VOICE_STT_API_KEY'),
        model: this.get('VOICE_STT_MODEL'),
      },
    };
  }

  /** specs/20261017-business-process-impact. The module-level route registration reads
   *  `process.env.BUSINESS_IMPACT_ENABLED` directly (module metadata is computed before DI exists);
   *  this getter is for injectable services that run after the container is built. */
  get businessImpactEnabled(): boolean {
    return this.get('BUSINESS_IMPACT_ENABLED') === 'true';
  }

  get voiceAudio(): {
    enabled: boolean;
    retentionDaysDefault: number;
    retentionDaysMax: number;
    maxChunkBytes: number;
    maxRecordingBytes: number;
  } {
    return {
      enabled: this.get('VOICE_AUDIO_ENABLED') === 'true',
      retentionDaysDefault: this.get('VOICE_RETENTION_DAYS_DEFAULT'),
      retentionDaysMax: this.get('VOICE_RETENTION_DAYS_MAX'),
      maxChunkBytes: this.get('VOICE_MAX_AUDIO_CHUNK_BYTES'),
      maxRecordingBytes: this.get('VOICE_MAX_RECORDING_BYTES'),
    };
  }

  /** Feature 054 (Org Memory, FR-008) — see config.schema.ts. */
  get orgMemoryQueryTimeoutMs(): number {
    return this.get('ORG_MEMORY_QUERY_TIMEOUT_MS');
  }

  /** 20260823-grandbo-memory-architecture (research.md R11) — see config.schema.ts. */
  get bedrockEmbeddingModelId(): string {
    return this.get('BEDROCK_EMBEDDING_MODEL_ID');
  }

  /** 20260823-grandbo-memory-architecture (research.md R8/review S6) — see config.schema.ts. */
  get orgMemoryEmbedTimeoutMs(): number {
    return this.get('ORG_MEMORY_EMBED_TIMEOUT_MS');
  }

  /** specs/20260825-architecture-map (senior design review M1/M2) — see config.schema.ts. */
  get architectureQueryTimeoutMs(): number {
    return this.get('ARCHITECTURE_QUERY_TIMEOUT_MS');
  }

  /** specs/20260825-architecture-map (senior design review S2/R21) — see config.schema.ts. */
  get architectureIngestAbandonAfterMs(): number {
    return this.get('ARCHITECTURE_INGEST_ABANDON_AFTER_MS');
  }

  /** #1035 — see config.schema.ts. */
  get diagnosisRunTimeoutMs(): number {
    return this.get('DIAGNOSIS_RUN_TIMEOUT_MS');
  }

  // Feature 046 (FR-009/FR-028) REMOVED the `datadog` getter. The Datadog signals
  // plugin now reads the same per-tenant connection the integrations wizard
  // writes — Landfall is multi-tenant SaaS, so a process-wide API key cannot be
  // correct for more than one organization and an env-sourced credential is not a
  // fallback but a bug. See `TenantCredentialResolver`.

  /**
   * Feature 038 — the salt used to derive `GET /me`'s pseudonymous
   * `analyticsId` (`'lf_' + HMAC-SHA256(salt, 'user:'+userId).slice(0,16)`).
   * `undefined` when unset — callers must omit `analyticsId` entirely in that
   * case, never fall back to a default salt (contracts/analytics-events.md §4).
   */
  get analyticsIdSalt(): string | undefined {
    return this.get('ANALYTICS_ID_SALT');
  }

  /**
   * Feature 102 — server-side product analytics destination. The emitter sends
   * nothing unless a key is present AND {@link analyticsIdSalt} is set, so an
   * environment that forgot either one is silent rather than emitting events
   * attributed to nobody, or worse, to a shared placeholder person.
   */
  get productAnalytics(): { key?: string; host?: string } {
    return {
      key: this.get('PRODUCT_ANALYTICS_KEY'),
      host: this.get('PRODUCT_ANALYTICS_HOST'),
    };
  }

  /**
   * Feature 041: where per-tenant integration secret VALUES are stored.
   * `backend` selects the SecretsBackend adapter (`aws` targets the secret
   * manager reached via {@link aws} — LocalStack in dev/CI; `memory` is
   * test-only; `vault` is not implemented in this release). `namePrefix`
   * scopes the secret-manager entry names for least-privilege IAM policy.
   */
  get integrationSecrets(): { backend: 'aws' | 'memory' | 'vault'; namePrefix: string } {
    return {
      backend: this.get('INTEGRATION_SECRETS_BACKEND'),
      namePrefix: this.get('INTEGRATION_SECRETS_PREFIX'),
    };
  }

  /**
   * Feature 043 — per-tenant OIDC federation (FR-054, FR-031).
   *
   * `allowInsecureHttp` is **clamped to `false` in production, here**, not at
   * the call site. There is exactly one place this can be got wrong, and this
   * is it: a plain-text discovery/JWKS fetch in a deployed environment would
   * make every provider validation trivially interceptable. `TENANT_IDP_ALLOW_INSECURE`
   * is never set in any deployed environment (see `deploy/aws/README.md`), and
   * this clamp means that even if it were, it would have no effect.
   */
  get tenantIdp(): { enabled: boolean; allowInsecureHttp: boolean } {
    const requested = this.get('TENANT_IDP_ALLOW_INSECURE') === 'true';
    return {
      enabled: this.get('TENANT_IDP_ENABLED') === 'true',
      allowInsecureHttp: this.nodeEnv === 'production' ? false : requested,
    };
  }
  /**
   * The DNS servers domain-claim verification asks instead of the system resolver
   * (`DOMAIN_CLAIM_DNS_SERVERS`), or `[]` for the system resolver. Always `[]` in
   * production, here and nowhere else: verification is what proves an organization owns a
   * domain, and a resolver of the operator's choosing could prove any.
   */
  get domainClaimDnsServers(): string[] {
    if (this.nodeEnv === 'production') return [];
    return (this.get('DOMAIN_CLAIM_DNS_SERVERS') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }


  /**
   * specs/106-url-ssrf-boundary (epic #331) — the integrations boundary's own
   * insecure-URL escape hatch, mirroring {@link tenantIdp}'s
   * `allowInsecureHttp` getter EXACTLY, including the clamp-in-the-config-
   * service placement: `INTEGRATIONS_ALLOW_INSECURE_URL` is never set in any
   * deployed environment, and this clamp means that even if it were, it would
   * have no effect. Consumed by `IntegrationsService.checkUrlFields` (and the
   * Buzz connection service's own call into it) as the `allowInsecureHttp`
   * flag on `@landfall/net-policy`'s `resolveAndValidate`, composed with
   * `devExemptAddressPolicy`/`devExemptHostnamePolicy` when true — see that
   * service for how it composes with the per-provider `AddressPolicy` tier
   * (E1), which is an orthogonal, always-on classification and NOT gated by
   * this flag.
   */
  get integrations(): { allowInsecureUrls: boolean } {
    const requested = this.get('INTEGRATIONS_ALLOW_INSECURE_URL') === 'true';
    return {
      allowInsecureUrls: this.nodeEnv === 'production' ? false : requested,
    };
  }

  /**
   * Which organizations may use the per-connection "plain http to a private
   * address" opt-in, and to which ranges. Both lists empty (the default) means
   * the opt-in is refused for every organization. A multi-tenant deployment's
   * RFC 1918 space is the PLATFORM's network (Loki with auth disabled, OpenFGA,
   * …), so only a deliberately listed organization, reaching deliberately
   * listed ranges, may use it. Consumed by `IntegrationsService` (save time,
   * Test connection) and `TenantCredentialResolver` (every read); the CIDRs are
   * enforced per resolved address, per hop, by `@landfall/net-policy`.
   */
  get integrationsPrivateHttp(): { orgIds: string[]; cidrs: string[] } {
    const list = (value: string | undefined): string[] =>
      (value ?? '')
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v.length > 0);
    return {
      orgIds: list(this.get('INTEGRATIONS_PRIVATE_HTTP_ORG_IDS')),
      cidrs: list(this.get('INTEGRATIONS_PRIVATE_HTTP_CIDRS')),
    };
  }

  /**
   * Feature 043 (FR-050, T004) — Keycloak is OPTIONAL. `dev` is deployed with
   * no Keycloak at all (feature 035, `deploy_keycloak = false`), and after this
   * feature Keycloak is only ever reachable by `isInternal` organizations. An
   * absent configuration must therefore yield "there is no personnel branch",
   * never a boot failure and never a silent fallback to another branch.
   *
   * Returns `undefined` when `KEYCLOAK_URL` is empty or explicitly disabled.
   * Callers MUST treat `undefined` as "the keycloak branch does not exist here".
   */
  get keycloakOptional():
    | { url: string; realm: string; clientId: string; clientSecret: string; cliClientId: string }
    | undefined {
    const url = this.get('KEYCLOAK_URL').trim();
    if (!url || url.toLowerCase() === 'disabled' || url.toLowerCase() === 'none') {
      return undefined;
    }
    return this.keycloak;
  }

  /**
   * Feature 043 FR-049 (task T078) — the DEPRECATED-BROKER-PATH WINDOW.
   *
   * While it is open, a Keycloak credential presented for an organization that
   * was once brokered through Keycloak is still accepted, and is audited with
   * `reason: 'deprecated-broker-path'` on **every** use.
   *
   * ── Why it defaults to OPEN ────────────────────────────────────────────
   * The ordering hazard the analyze pass caught: T078 must land BEFORE T076
   * narrows the branch to `isInternal`, or the very organizations the window
   * exists to protect are locked out the moment the narrowing ships. A window
   * that defaulted CLOSED would re-create that hazard for any environment whose
   * operator did not know to set an environment variable — which is every
   * environment, on the day of the deploy.
   *
   * ── Why it is nonetheless BOUNDED ──────────────────────────────────────
   * Research Decision 9 specifies a *bounded* window closing on a dated task,
   * not a permanent exception. So it has a hard-coded deadline in code rather
   * than living forever behind a flag nobody revisits: after
   * {@link BROKER_WINDOW_DEFAULT_CLOSES_AT} it is closed whether or not anyone
   * remembered, and `KEYCLOAK_BROKER_WINDOW_UNTIL` can only be used to close it
   * EARLIER or to move the date deliberately.
   *
   * The expected population is zero: `deploy/aws/envs/dev` ran with
   * `deploy_keycloak = false`, and `envs/prod` has never been applied, so no
   * organization has ever been brokered anywhere. T079 re-verifies that with a
   * query before T081 closes the window for good.
   */
  get keycloakBrokerWindow(): { open: boolean; closesAt: Date } {
    const raw = this.get('KEYCLOAK_BROKER_WINDOW_UNTIL').trim();
    const parsed = raw ? new Date(raw) : undefined;
    // An unparseable override must not silently widen the window; fall back to
    // the compiled-in deadline rather than to "open forever".
    const closesAt =
      parsed && !Number.isNaN(parsed.getTime())
        ? parsed
        : new Date(BROKER_WINDOW_DEFAULT_CLOSES_AT);
    return { open: Date.now() < closesAt.getTime(), closesAt };
  }

  /**
   * Feature 118 (CXI-2, research.md R10) — which `ContextDriver` implementation
   * `edge.module.ts`'s DI factory binds to, and where to reach it. `undefined`
   * `cxiEndpoint` is the ordinary case (the default `'postgres'` driver never
   * reads it); the factory itself is what turns `driver === 'grpc'` with an
   * empty endpoint into a thrown configuration error at boot — this getter
   * only reports what was configured, it doesn't validate the combination.
   */
  get contextDriver(): { driver: 'postgres' | 'grpc'; cxiEndpoint: string | undefined } {
    const endpoint = this.get('CXI_ENDPOINT').trim();
    return { driver: this.get('CONTEXT_DRIVER'), cxiEndpoint: endpoint ? endpoint : undefined };
  }

  /**
   * Feature 20260818 — the ONE platform-level GitHub App registration, shared
   * across every tenant's installation (research D2). `enabled` is true only
   * when all three of appId/privateKey/webhookSecret are non-empty — a
   * partially-configured App is treated as not configured at all, never a
   * degraded-but-usable state (same fail-closed posture as `mcpGateway`'s
   * `tokenSecret` check).
   */
  get githubApp(): {
    enabled: boolean;
    appId: string;
    privateKey: string;
    webhookSecret: string;
    appSlug: string;
  } {
    const appId = this.get('GITHUB_APP_ID').trim();
    // Real bug, found 2026-08-21: `render-env.sh.tftpl` regenerates .env with
    // `aws ssm get-parameters-by-path --output text | awk -F'\t' ...`, which
    // splits on real newline bytes — a PEM's own actual line breaks would
    // corrupt that per-line NAME=VALUE parsing (and everything after it in
    // the same output stream). So a multi-line PEM MUST be stored as a
    // single line with literal `\n` (two characters) standing in for real
    // line breaks — the standard convention for a PEM in a one-line env var
    // — and unescaped back into a real PEM exactly here, the one place this
    // value is read. `.replace()` on a value that already has real newlines
    // and no literal `\n` sequences is a harmless no-op, so this is safe
    // regardless of which form the stored value takes.
    const privateKey = this.get('GITHUB_APP_PRIVATE_KEY').replace(/\\n/g, '\n');
    const webhookSecret = this.get('GITHUB_APP_WEBHOOK_SECRET');
    return {
      enabled: appId.length > 0 && privateKey.trim().length > 0 && webhookSecret.trim().length > 0,
      appId,
      privateKey,
      webhookSecret,
      appSlug: this.get('GITHUB_APP_SLUG').trim(),
    };
  }

  // ── 20260825-service-extraction-roadmap accessors ─────────────────────────

  /**
   * Whether THIS process runs the given background role (research R2).
   *
   * Three-valued semantics, and the unset case is load-bearing: an UNSET
   * `BACKGROUND_ROLES` means legacy mode — every role runs in-process wherever
   * its module is loaded, which is exactly the pre-extraction behavior and the
   * documented kill-switch position (spec FR-013). `'none'` runs nothing;
   * a comma list runs exactly the named roles. Whitespace and empty entries
   * are tolerated ('relay, sweeps' works); an empty STRING is treated as
   * unset rather than as 'none', because render-env templating can produce
   * `BACKGROUND_ROLES=` for an unconfigured environment and that must not
   * silently disable in-process sweeps.
   */
  runsBackgroundRole(role: BackgroundRole): boolean {
    const raw = (this.get('BACKGROUND_ROLES') ?? '').trim();
    if (raw === '') return true; // unset/empty ⇒ legacy: everything in-process
    if (raw === 'none') return false;
    return raw
      .split(',')
      .map((r) => r.trim())
      .includes(role);
  }

  /** US1: 'inline' (default, byte-identical to today) or 'queue' — see DiagnosisLauncher. */
  // ── Pluggable core selectors (specs/20260906-202137-pluggable-core) ─────────────────────

  /** Phase 0: mail delivery port selector. */
  get mailTransport(): 'smtp' | 'memory' {
    return this.get('MAIL_TRANSPORT');
  }

  /**
   * Phase 0: the investigator's model provider, with the legacy LANDFALL_AGENT_PROVIDER alias
   * (research R3, review F15). Fail closed: both set to different values is a configuration
   * error, and an alias value outside the enum is rejected here rather than silently mapped.
   */
  get modelProvider(): {
    name: 'ollama' | 'bedrock' | 'anthropic' | 'openai-compatible' | 'memory';
    ollama: { baseUrl: string; modelId: string };
    bedrock: { modelId: string };
    anthropic: { apiKey: string; modelId: string };
    openaiCompatible: { baseUrl: string; apiKey: string; modelId: string };
  } {
    const explicit = this.get('MODEL_PROVIDER');
    const legacy = (this.get('LANDFALL_AGENT_PROVIDER') ?? '').trim();
    const names = ['ollama', 'bedrock', 'anthropic', 'openai-compatible', 'memory'] as const;
    let name: (typeof names)[number] = 'ollama';
    if (explicit && legacy && explicit !== legacy) {
      throw new Error(
        `MODEL_PROVIDER=${explicit} and LANDFALL_AGENT_PROVIDER=${legacy} disagree; set only MODEL_PROVIDER (accepted: ${names.join(', ')})`,
      );
    }
    if (explicit) name = explicit;
    else if (legacy) {
      if (!(names as readonly string[]).includes(legacy)) {
        throw new Error(
          `LANDFALL_AGENT_PROVIDER=${legacy} is not a known model provider (accepted: ${names.join(', ')})`,
        );
      }
      name = legacy as (typeof names)[number];
    }
    return {
      name,
      ollama: { baseUrl: this.get('OLLAMA_BASE_URL'), modelId: this.get('OLLAMA_MODEL') },
      bedrock: { modelId: this.get('BEDROCK_MODEL_ID') },
      anthropic: { apiKey: this.get('ANTHROPIC_API_KEY'), modelId: this.get('ANTHROPIC_MODEL') },
      openaiCompatible: {
        baseUrl: this.get('OPENAI_COMPAT_BASE_URL'),
        apiKey: this.get('OPENAI_COMPAT_API_KEY'),
        modelId: this.get('OPENAI_COMPAT_MODEL'),
      },
    };
  }

  /** Phase 0: billing provider port selector (port only; billing behaviour is frozen). */
  get billingProvider(): 'stripe' | 'memory' {
    return this.get('BILLING_PROVIDER');
  }

  /** Phase 1: key-value store / lock / pub-sub selector (libs/kv). */
  get kvStore(): 'redis' | 'memory' {
    return this.get('KV_STORE');
  }

  /** Phase 1: domain event bus selector. */
  get eventBus(): 'nats' | 'memory' {
    return this.get('EVENT_BUS');
  }

  /** Phase 1: widget executor selector and its sandbox-worker companions. */
  get widgetExecutor(): {
    executor: 'inprocess' | 'sandbox-worker' | 'memory';
    workerUrl: string;
    workerToken: string;
  } {
    return {
      executor: this.get('WIDGET_EXECUTOR'),
      workerUrl: this.get('SANDBOX_WORKER_URL'),
      workerToken: this.get('SANDBOX_WORKER_TOKEN'),
    };
  }

  /** Phase 2: organization-memory backend selector and its Zep companion. */
  get orgMemoryBackend(): { backend: 'postgres' | 'memory' | 'zep'; zepApiKey: string } {
    return { backend: this.get('ORG_MEMORY_BACKEND'), zepApiKey: this.get('ZEP_API_KEY') };
  }

  /** specs/20261002-second-brain-learning-cycle (FR-027): the learning pass
   * that runs when an incident is resolved. `enabled` and `useModel` are
   * opt-OUT (only the literal 'false' turns either off), matching their
   * schema defaults. */
  get orgLearning(): { enabled: boolean; useModel: boolean; modelTimeoutMs: number; mergeDistance: number } {
    const timeout = Number(this.get('ORG_LEARNING_MODEL_TIMEOUT_MS'));
    const distance = Number(this.get('ORG_LEARNING_MERGE_DISTANCE'));
    return {
      enabled: String(this.get('ORG_LEARNING_ENABLED') ?? 'true') !== 'false',
      useModel: String(this.get('ORG_LEARNING_USE_MODEL') ?? 'true') !== 'false',
      modelTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 120_000,
      mergeDistance: Number.isFinite(distance) && distance > 0 && distance <= 1 ? distance : 0.25,
    };
  }

  /**
   * specs/20261010-cost-guardrails: the raw AI spend limit variables, exactly as set. Not parsed here:
   * `@landfall/ai-guardrails` reads them tolerantly (a value it cannot read becomes the safe default)
   * and reports which ones it could not, so this config lib stays free of that dependency.
   */
  get aiLimitEnv(): Record<string, string | undefined> {
    const keys = [
      'AI_ENABLED',
      'AI_REQUIRE_VERIFIED_EMAIL_SINCE',
      'AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY',
      'AI_CHAT_REPLIES_PER_ORG_PER_DAY',
      'AI_LEARNING_PASSES_PER_ORG_PER_DAY',
      'AI_ARCH_INGESTS_PER_ORG_PER_DAY',
      'AI_EMBEDDING_CALLS_PER_ORG_PER_DAY',
      'AI_INCIDENTS_PER_ORG_PER_DAY',
      'WIDGET_BUILDS_PER_ORG_PER_DAY',
      'INVITES_MAX_PER_ORG_PER_DAY',
      'AI_DIAGNOSIS_RUNS_PER_INCIDENT',
      'AI_DIAGNOSIS_COOLDOWN_SECONDS',
      'ARTIFACTS_MAX_PER_ORG',
      'ARTIFACTS_MAX_BYTES_PER_ORG',
      'ORGS_MAX_PER_USER',
      'AI_AGENT_MAX_MODEL_CALLS',
      'AI_AGENT_MAX_TOOL_CALLS',
      'AI_AGENT_MAX_INPUT_TOKENS',
      'AI_BEDROCK_RPM_BUDGET',
      'AI_BEDROCK_ORG_RPM_MAX',
      'AI_BEDROCK_RPM_MAX_WAIT_MS',
      'SIGNUP_MAX_PER_IP_PER_DAY',
      'SIGNUP_MAX_PER_EMAIL_PER_HOUR',
      'SIGNUP_BLOCKED_EMAIL_DOMAINS',
    ] as const;
    const env: Record<string, string | undefined> = {};
    for (const key of keys) env[key] = this.get(key);
    return env;
  }

  /** Cloudflare Turnstile secret key; empty means the registration check is off. */
  get turnstileSecretKey(): string {
    return (this.get('TURNSTILE_SECRET_KEY') ?? '').trim();
  }

  /** Optional JSON override of the AI usage report's price table. */
  get aiPriceTableJson(): string | undefined {
    return this.get('AI_PRICE_TABLE_JSON');
  }

  /** Phase 2: process-level default on-call provider (per-tenant override wins). */
  get oncallProvider(): 'pagerduty' | 'memory' {
    return this.get('ONCALL_PROVIDER');
  }

  /** Phase 3: authorization engine selector. */
  get authorizer(): 'openfga' | 'memory' {
    return this.get('AUTHORIZER');
  }

  /** Phase 3: audit sink selector and fan-out list. */
  get auditSink(): { primary: 'postgres' | 'memory'; fanout: string[] } {
    const raw = this.get('AUDIT_SINK_FANOUT').trim();
    return {
      primary: this.get('AUDIT_SINK'),
      fanout:
        raw === ''
          ? []
          : raw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
    };
  }

  /** Phase 3: OpenFeature provider selector and flagd companions. */
  get featureFlags(): { provider: 'builtin' | 'flagd'; flagdHost: string; flagdPort: number } {
    return {
      provider: this.get('FEATURE_FLAGS_PROVIDER'),
      flagdHost: this.get('FLAGD_HOST'),
      flagdPort: this.get('FLAGD_PORT'),
    };
  }

  /** Phase 3: workflow runner selector. */
  get workflowRunner(): 'steps' | 'memory' {
    return this.get('WORKFLOW_RUNNER');
  }

  /** Read by the sandbox-worker process only. */
  get widgetDataEndpoint(): string {
    return this.get('WIDGET_DATA_ENDPOINT');
  }

  /** Phase 0: companions for INTEGRATION_SECRETS_BACKEND=vault (OpenBao/Vault KV v2). */
  get vault(): { addr: string; token: string; mount: string } {
    return {
      addr: this.get('VAULT_ADDR'),
      token: this.get('VAULT_TOKEN'),
      mount: this.get('VAULT_KV_MOUNT'),
    };
  }

  get diagnosisExecution(): 'inline' | 'queue' {
    return this.get('DIAGNOSIS_EXECUTION');
  }

  /** US3: 'local' (default, in-process gateway) or 'remote' (emitter + gateway entrypoint). */
  get realtimeMode(): 'local' | 'remote' {
    return this.get('REALTIME_MODE');
  }

  /** US5: whether the artifact grant/finalize routes exist at all. */
  get artifactDirectUploadEnabled(): boolean {
    return this.get('ARTIFACT_DIRECT_UPLOAD_ENABLED') === 'true';
  }
}

/**
 * The dated end of FR-049's transition window (research Decision 9 step 4).
 *
 * 2026-11-01 is ~90 days after slice 6 was implemented (2026-08-01) — long
 * enough for an organization to notice a banner, run the SSO wizard and have
 * its people re-link, short enough that it is not a permanent second
 * authentication path. Task T081 removes the mechanism entirely; this constant
 * is the backstop for the case where that task slips.
 */
export const BROKER_WINDOW_DEFAULT_CLOSES_AT = '2026-11-01T00:00:00.000Z';
