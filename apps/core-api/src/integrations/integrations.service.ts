// integrations.service.ts — the Integrations surface (feature 018). Holds the
// provider registry, persists per-tenant config via a durable, RLS-protected
// ConfigStore (feature 041 — PrismaConfigStore, injected via CONFIG_STORE), and
// runs health checks. SECRET VALUES are never returned in listings. Real provider
// adapters call their real API in verify(), ONLY with the user's config — never
// autonomously.
import { effectiveRelayUrl } from '../buzz/relay-url';
import { isAgentIntegrationId } from '@landfall/contracts';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import {
  AwsIntegrationAdapter,
  // specs/20261003-020000-k8s-cluster-agent: a cluster running the Landfall cluster agent.
  KubernetesIntegrationAdapter,
  MysqlIntegrationAdapter,
  describeResolution,
  healthFreshness,
  resolveConnection,
  IntegrationRegistry,
  MockIntegrationAdapter,
  PagerDutyIntegrationAdapter,
  OpsgenieIntegrationAdapter,
  TelegramIntegrationAdapter,
  TeamsIntegrationAdapter,
  DatadogIntegrationAdapter,
  CoralogixIntegrationAdapter,
  SentryIntegrationAdapter,
  // 641-cortex-xdr-integration (epic #641): Palo Alto Cortex XDR — API Key + API Key ID
  // + tenant API base URL (research.md Decision 1), not OAuth2 despite the epic title.
  CortexXdrIntegrationAdapter,
  AzureIntegrationAdapter,
  GcpIntegrationAdapter,
  SlackIntegrationAdapter,
  GithubIntegrationAdapter,
  GithubAppAuth,
  // 20260824-otel-collector: Prometheus — the queryable store this feature's own Collector feeds.
  PrometheusIntegrationAdapter,
  // 20260821-160438-loki: Loki — self-hosted log aggregation, shipped by Promtail.
  LokiIntegrationAdapter,
  // 20260822-124217-grafana: Grafana — datasource-proxy reach plus incident-triggering via its
  // own Unified Alerting → the already-existing Alertmanager (zero new trigger code).
  GrafanaIntegrationAdapter,
  McpServerIntegrationAdapter,
  // 20260905-104436-buzz-acp-integration: Buzz — a chat provider whose key is generated
  // server-side; the adapter needs the runtime mode to decide whether an http relay is allowed.
  BuzzIntegrationAdapter,
  // 20260906-204144-data-source-sdk: the deterministic fake source, registered only under
  // LANDFALL_FAKE_SOURCE=1 (research R9).
  FakeSourceIntegrationAdapter,
  RemoteSourceIntegrationAdapter,
  // specs/20260825-vendor-status-watch (senior design review S2): no credential (status feeds
  // are public) — registered unconditionally, unlike the dev-gated fake source above.
  VendorStatusIntegrationAdapter,
  // specs/20261017-120818-jira-follow-ups: Jira Cloud, a work tracker (capability 'ticketing').
  JiraIntegrationAdapter,
  createJiraClient,
  readJiraConfig,
  type JiraClient,
  findUrlFields,
  allowsPlainHttpToPrivate,
  privateHttpEnabledFor,
  ALLOW_PLAIN_HTTP_PRIVATE_KEY,
  PLAIN_HTTP_PRIVATE_NOT_ENABLED,
  type PrivateHttpDeploymentPolicy,
  partitionSecrets,
  validateConfig,
  type ConfigStore,
  type IntegrationConfigValues,
  type IntegrationDescriptor,
  type StoredIntegration,
  // pluggable-core US4 (research.md R18): the per-tenant capability ports that
  // replaced this service's provider-named methods, and the OnCallProvider port.
  bindChatPort,
  bindOnCallReadPort,
  isChatIntegrationAdapter,
  isOnCallCapableAdapter,
  ProviderNotConfiguredError,
  type ChatPort,
  type OnCallCapableAdapter,
  type OnCallProvider,
  type OnCallReadPort,
  type RelayPort,
} from '@landfall/integrations';
import { PrismaService, withTenant, resolveTenantIdBySlug } from '@landfall/persistence';
// specs/106-url-ssrf-boundary (epic #331): the address/scheme SSRF boundary check.
import {
  classifyAddress,
  classifyHostname,
  devExemptAddressPolicy,
  devExemptHostnamePolicy,
  guardedFetch,
  resolveAndValidate,
  SafeFetchError,
  type AddressPolicy,
} from '@landfall/net-policy';
import { randomUUID } from 'node:crypto';
import { EVENT_BUS, subjectForEvent, type DomainEvent, type EventBus } from '@landfall/events';
import { FetchRelayClient, isAuthTag, type RelayClient } from '@landfall/buzz-bridge';
import type { BuzzResolvedConfig, PagerDutyWriteAccess, OpsgenieWriteAccess, JiraWriteAccess } from '@landfall/comms';
import { InMemoryOnCallProvider } from '../oncall/in-memory-oncall-provider';
import { PagerDutyOnCallProvider } from '../oncall/pagerduty-oncall-provider';
import { resolveOnCallProvider, tenantOnCallProviderId } from '../oncall/resolve-oncall-provider';
import { NATIVE_ONCALL_PROVIDER_ID, NativeOnCallProvider } from '../native-oncall/native-oncall-provider';
import { nativeOrgSettings } from '../native-oncall/native-oncall-data';
import { AppConfigService } from '@landfall/config';
// 20260906-204144-data-source-sdk: the transport-aware verify probe for the remote source.
import { probeRemoteSource } from '@landfall/signals';
import { IntegrationStaleNotifier } from './integration-stale-notifier';
import { AgentLivenessStore } from '../cluster-agents/agent-liveness';
import { MailerService } from '../onboarding/mailer.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { CONFIG_STORE } from './config-store.token';
import { DEFAULT_CONNECTION_ID, AWS_ROLE_DRAFT_CONNECTION_ID, assertConnectionId, isRoomScopedConnectionId } from './secrets-backend.port';
// 20260906-204144-data-source-sdk (US5, T066): per-organization install state from the
// marketplace. A leaf module (no cycle back through this one); see its header.
import { SourceInstallService } from '../marketplace/source-install.service';

/** A failing connection re-notifies at most once per 24h (feature 048
 * follow-up): flapping or frequent re-checks must not spam the admins. */
const STALE_NOTIFY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** Per-tenant egress posture derived from the config store (feature 028). Real
 * egress is DEFAULT-OFF: it is only `true` when a tenant admin has configured the
 * provider creds AND explicitly enabled real egress. */
export interface EgressStatus {
  slackConfigured: boolean;
  pagerDutyConfigured: boolean;
  /** 20260905-104436-buzz-acp-integration: a Buzz connection whose bot the relay has admitted. */
  buzzConfigured: boolean;
  /** pluggable-core US4: chat providers with a real send path of their own. */
  teamsConfigured: boolean;
  telegramConfigured: boolean;
  realEgressEnabled: boolean;
}

/** Internal marker entry id that records the per-tenant real-egress enablement.
 * Not a registered provider, so it never appears in any listing/read API. */
const EGRESS_FLAG_ID = 'oncall-egress';

// 195-paging-sync: the paging write-enable flag (senior design review finding
// M5) — see `getPagingWriteStatus`/`setPagingWriteEnabled` below.
export type PagingProviderId = 'pagerduty' | 'opsgenie';

export interface PagingWriteStatus {
  pagerDuty: { configured: boolean; writeEnabled: boolean; writeAsEmail?: string };
  opsgenie: { configured: boolean; writeEnabled: boolean };
}

/**
 * Feature 046 (FR-027): providers whose credentials are VERIFIED AGAINST THE
 * PROVIDER before the connection is persisted, so a credential that cannot
 * authenticate is refused at configuration time rather than left to fail later
 * inside an incident.
 *
 * Scoped to the telemetry/cloud capability set this feature owns. The paging and
 * chat providers keep their existing configure-then-test-separately behaviour —
 * this feature is explicitly out of scope for them ("they already read per-tenant
 * config correctly"), and silently changing the semantics of six adapters would
 * be a larger blast radius than the requirement asked for. Recorded as a
 * deliberate narrowing in research.md D7.
 */
// 20260821-160438-loki: 'loki' joins this set too — its verify() calls /loki/api/v1/labels,
// equally cheap (research.md R11).
// 20260824-otel-collector: 'prometheus' joins this set — its verify() is one cheap
// /api/v1/status/buildinfo call, the same shape as coralogix's/sentry's own pre-save checks.
// 20260906-204144-data-source-sdk (research R6): `remote-source` joins the set so a row is never
// saved unverified, and because its verify is what CAPTURES the capabilities the row stores.
const VERIFY_BEFORE_SAVE = new Set([
  'aws',
  'datadog',
  'coralogix',
  'sentry',
  'azure',
  'gcp',
  'github',
  'prometheus',
  'loki',
  'grafana',
  'remote-source',
  // 641-cortex-xdr-integration (M1 — an extra registration point this feature's own
  // direct-source-read found beyond the senior review's own list): required so FR-002's
  // verify-before-save behavior actually fires on configure().
  'cortex-xdr',
  // specs/20261017-120818-jira-follow-ups (senior design review finding 14): the
  // credential and the project are checked before anything is stored (FR-006).
  'jira',
]);

/** The `platform_settings` row that switches every Jira push off platform-wide
 * (senior design review finding 20). A missing row, or any value but 'false',
 * leaves pushes to each organization's own write flag. */
const JIRA_PUSH_SETTING_KEY = 'jira_push_enabled';

/** Byte/time budget for one Jira REST call (an issue, a status, a label search). */
const JIRA_READ_MAX_BYTES = 1024 * 1024;
const JIRA_TIMEOUT_MS = 15_000;

/** The tenant's Jira connection for READS (the status sweep), independent of the
 * write flag: a connected, write-disabled Jira is still read for status (FR-007). */
export type JiraConnectionAccess =
  | { ok: true; client: JiraClient; projectKey: string; siteUrl: string; writeEnabled: boolean }
  | { ok: false; reason: 'not-configured' };

/** What the follow-ups list says about Jira, read without a secret. */
export interface JiraStatusView {
  connected: boolean;
  writeEnabled: boolean;
  projectKey?: string;
}

/**
 * FR-009, resolved by the operator: "for now let's start with one integration of
 * Datadog per org." A SCOPING CHOICE, not a structural limit — the storage
 * introduced by FR-021 holds several, and lifting the cap is deleting an entry
 * from this set. Multi-connection exists because AWS needs it (several accounts).
 */
const SINGLE_CONNECTION_PROVIDERS = new Set(['datadog']);

/**
 * specs/106-url-ssrf-boundary (epic #331 senior design review finding E1,
 * operator-resolved): the per-provider-class `AddressPolicy` tier.
 *
 * Providers where an organization self-hosts telemetry infrastructure on its
 * OWN private network get the laxer `'allow-private'` tier — the SSRF risk is
 * bounded (an admin configuring infrastructure they already control), and the
 * documented, shipped setup for each of these is exactly a private/internal
 * address or hostname (`http://prometheus:9090`, `http://loki.internal:3100`,
 * a Grafana/remote-source instance on the org's own VPC). Every other
 * provider — Buzz's `relayUrl` (an attacker-reachable relay a customer types
 * in), the mock adapter's arbitrary admin-typed `baseUrl`, AWS's `endpoint`,
 * Datadog/Sentry's self-hosted-override `apiBase`, Teams' `webhookUrl`, the
 * MCP-server's `url` — keeps the strict `'public-only'` default. Cloud
 * metadata (`link-local`) and loopback-in-production are refused under
 * EITHER tier regardless of this map — see `@landfall/net-policy`'s
 * `ip-policy.ts` header comment.
 *
 * A NEW provider defaults to the strict tier unless explicitly added here —
 * the safe default is "arbitrary destination", not "my own network".
 */
const ALLOW_PRIVATE_ADDRESS_PROVIDERS = new Set(['prometheus', 'loki', 'grafana', 'remote-source']);

/** Byte/time budget for a self-hosted provider's guarded verify fetch. Matches the
 * resolver's telemetry-read budget (`TenantCredentialResolver`), not
 * `@landfall/net-policy`'s OIDC-sized defaults, which a capabilities document or
 * datasource listing can exceed. */
const VERIFY_READ_MAX_BYTES = 8 * 1024 * 1024;
const VERIFY_READ_TIMEOUT_MS = 30_000;

function addressPolicyForProvider(id: string): AddressPolicy {
  return ALLOW_PRIVATE_ADDRESS_PROVIDERS.has(id) ? 'allow-private' : 'public-only';
}

/** specs/106-url-ssrf-boundary, contracts/url-policy-refusal.md. Never a plain
 * string — distinguishable from every other `configure`/`health-check`
 * failure by `error === 'url_refused'` alone. */
export interface UrlPolicyRefusal {
  error: 'url_refused';
  field: string;
  reason: string;
}

/** contracts/url-policy-refusal.md's reason-mapping rows 3/5/7/8/9: a
 * `SafeFetchError`'s address/hostname-level `IpRefusalReason` when one is
 * present (a forbidden destination), else the fetch-level `FetchRefusalReason`
 * itself, with `invalid_url` renamed to the more caller-meaningful
 * `'unparseable'`. */
function urlPolicyReason(e: SafeFetchError): string {
  if (e.addressReason) return e.addressReason;
  return e.reason === 'invalid_url' ? 'unparseable' : e.reason;
}

/** One configured connection, as returned to an administrator. Never a secret value. */
export interface ConnectionView {
  integrationId: string;
  connectionId: string;
  label?: string;
  nonSecrets: IntegrationConfigValues;
  secretKeys: string[];
  configuredAt: string;
  lastHealthCheckAt?: string;
  lastHealthStatus?: 'connected' | 'failed';
}

/** Stored row → the administrator-facing connection view. Never a secret value. */
function toConnectionView(c: StoredIntegration): ConnectionView {
  return {
    integrationId: c.integrationId,
    connectionId: c.connectionId,
    ...(c.label ? { label: c.label } : {}),
    nonSecrets: c.nonSecrets,
    secretKeys: c.secretKeys,
    configuredAt: c.configuredAt,
    ...(c.lastHealthCheckAt ? { lastHealthCheckAt: c.lastHealthCheckAt } : {}),
    ...(c.lastHealthStatus ? { lastHealthStatus: c.lastHealthStatus } : {}),
  };
}

@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);
  private readonly staleNotifier: IntegrationStaleNotifier;

  // Concrete adapter instances kept so feature-028 can call the real operations
  // (readOnCall / sendMessage / ensureIncidentChannel) — the same instances are
  // registered below.
  private readonly slackAdapter = new SlackIntegrationAdapter();
  private readonly pagerDutyAdapter = new PagerDutyIntegrationAdapter();

  private readonly registry = new IntegrationRegistry()
    .register(this.slackAdapter)
    .register(this.pagerDutyAdapter)
    .register(new OpsgenieIntegrationAdapter())
    .register(new TelegramIntegrationAdapter())
    .register(new TeamsIntegrationAdapter())
    .register(new DatadogIntegrationAdapter())
    .register(new CoralogixIntegrationAdapter())
    .register(new SentryIntegrationAdapter())
    .register(new CortexXdrIntegrationAdapter())
    .register(new AzureIntegrationAdapter())
    .register(new GcpIntegrationAdapter())
    // 20260824-otel-collector: no DI dependency needed (unlike aws/github below) — Prometheus
    // has no platform-level credential to share with another call site.
    .register(new PrometheusIntegrationAdapter())
    .register(new LokiIntegrationAdapter())
    // 20260822-124217-grafana: no DI dependency needed — Grafana has no platform-level credential
    // to share with another call site, same as Prometheus/Loki above.
    .register(new GrafanaIntegrationAdapter())
    // pluggable-core US4 (T084): the generic MCP-server telemetry source. One
    // registration line is the whole integration-side cost of a new source.
    .register(new McpServerIntegrationAdapter())
    // specs/20260825-vendor-status-watch (S2): no DI dependency needed — vendor-status has no
    // platform-level credential to share with another call site, same as Prometheus/Loki above.
    .register(new VendorStatusIntegrationAdapter())
    // specs/20261017-120818-jira-follow-ups: strict 'public-only' address tier (the default).
    .register(new JiraIntegrationAdapter());

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    private readonly mailer: MailerService,
    private readonly config: AppConfigService,
    // Feature 046 (FR-006): AWS/CloudWatch becomes the 11th provider. Injected
    // rather than `new`ed because the signals credential resolver needs the SAME
    // adapter — both must agree on what a valid AWS connection is, and on how a
    // role connection turns into short-lived credentials.
    private readonly awsAdapter: AwsIntegrationAdapter,
    // Feature 20260818: GitHub — injected for the same reason AWS is: the
    // signals path (`libs/signals/src/plugins/github`) needs the SAME
    // `GithubAppAuth` the adapter's verify() uses, both resolved from the one
    // platform-level App registration (research D2).
    private readonly githubAdapter: GithubIntegrationAdapter,
    // Feature 20260818 (T013): the install-callback flow
    // (`GithubInstallationController`) needs the App-level JWT to resolve an
    // `installationId` to its owning org login BEFORE any connection exists to
    // read a token from — the adapter's own `verify()` only runs against an
    // already-configured connection. Same singleton instance as the adapter's
    // and the signals path's, wired via the module's `useFactory` (research D2).
    private readonly githubAppAuth: GithubAppAuth,
    // 2026-08-17: the activation emitter (`integration.connected`). Provided by
    // the global AnalyticsModule, so no module import is needed.
    private readonly analytics: AnalyticsService,
    // 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state. Optional
    // so the spec files that construct this class positionally are untouched; absent means
    // every source counts as installed, which is also what an organization that never
    // chose resolves to (`resolveInstalled`).
    @Optional() private readonly installs?: SourceInstallService,
    // 20260825-architecture-auto-mapping (senior design review M4, research R16): publishes
    // 'integration.connected' after a successful aws/github save, so ArchitectureModule's own
    // reactor listener can trigger a mapping pass WITHOUT this service depending on
    // ArchitectureModule at all — the coupling is entirely through the event bus. Optional for
    // the same reason `installs` is: spec files that construct this class positionally stay
    // untouched, and a missing bus degrades to "no connection-changed trigger this time" (the
    // daily scheduled pass is an unconditional backstop, research R16) rather than a hard
    // failure of the connection flow itself.
    @Optional() @Inject(EVENT_BUS) private readonly bus?: EventBus,
    // specs/20261003-020000-k8s-cluster-agent (S2): the cluster agents' liveness, which the
    // `kubernetes` adapter's verify READS (it never probes a cluster). Optional for the same
    // reason as the two above; absent, a cluster connection's health check says so.
    @Optional() private readonly clusterLiveness?: AgentLivenessStore,
  ) {
    this.staleNotifier = new IntegrationStaleNotifier(this.prisma, this.mailer, this.config);
    this.registry.register(
      new KubernetesIntegrationAdapter(
        this.clusterLiveness ? (tenantId, connectionId) => this.clusterLiveness!.view(tenantId, 'kubernetes', connectionId) : undefined,
      ),
    );
    // specs/20261003-030000-mysql-signals: the standalone MySQL agent, same liveness path.
    this.registry.register(
      new MysqlIntegrationAdapter(
        this.clusterLiveness ? (tenantId, connectionId) => this.clusterLiveness!.view(tenantId, 'mysql', connectionId) : undefined,
      ),
    );
    // 20260905-104436-buzz-acp-integration: registered here rather than in the field initializer
    // because the adapter reads the runtime mode (an http relay is only acceptable outside
    // production, for the MockServer relay).
    this.registry.register(new BuzzIntegrationAdapter(undefined, this.config.nodeEnv !== 'production'));
    this.registry.register(this.awsAdapter);
    this.registry.register(this.githubAdapter);
    // specs/335-mock-adapter-registry-decision (epic #331 issue #335): `mock` is
    // "a template/test IntegrationAdapter" (its own file header) that fetches an
    // admin-supplied `baseUrl` with the organization's own API key as a bearer
    // token, with no evidence any real customer/demo/CTF flow ever used it
    // (research.md R1 — three test files, zero product surfaces). Gated behind
    // the SAME explicit opt-in shape `LANDFALL_FAKE_SOURCE` already established
    // for this exact class of decision, four days earlier, in this same
    // constructor — NOT `nodeEnv`/`DEPLOY_ENV` (see research.md R2: those solve
    // the INVERTED problem of staying reachable on AWS `dev`, which is the one
    // environment this decision most needs to close it in).
    if (process.env.LANDFALL_MOCK_PROVIDER === '1') {
      this.registry.register(new MockIntegrationAdapter());
    }
    // 20260906-204144-data-source-sdk (research R9): the fake source is a development aid, never
    // a provider a customer should see. Gated on an explicit opt-in flag rather than on
    // nodeEnv, so even a local run has to ask for it and a production process cannot list it.
    if (process.env.LANDFALL_FAKE_SOURCE === '1') {
      this.registry.register(new FakeSourceIntegrationAdapter());
    }
    // 20260906-204144-data-source-sdk (research R6): the generic remote source. The adapter is
    // handed the platform's probe (health then capabilities over the connection's own transport,
    // schema-validated) so gRPC verifies here too. A plaintext endpoint is only acceptable outside
    // production, the same gate Buzz's http relay uses above; a production connection is https/grpcs.
    this.registry.register(
      new RemoteSourceIntegrationAdapter((connection, ctx) =>
        probeRemoteSource({
          ...connection,
          // Also plaintext when the connection's admin-set private-network opt-in is on
          // (http transport only). That only lifts the http client's own scheme gate:
          // `ctx.fetchImpl` is `verifyFetchFor`'s guarded fetch, which still refuses
          // plain http unless the deployment lists this organization, and then only to
          // private/unique-local addresses inside the listed CIDRs, on every hop.
          insecure: this.config.nodeEnv !== 'production' || connection.allowPlainHttpPrivate === true,
          fetchImpl: ctx.fetchImpl,
        }),
      ),
    );
  }

  /** Resolve strictly: an unknown slug is a 404, never a fabricated pseudo-tenant
   * id (FR-014). The prior `org?.id ?? slug` fallback could not survive contact
   * with a tenant-isolated table (`withTenant` rejects non-UUID tenant ids). */
  private async tenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  /**
   * Feature 20260818 (T013): a public door onto the same slug→tenantId
   * resolution `tenantId()` already does — `GithubInstallationController`
   * needs it to mint `state` for a tenant before any GitHub connection
   * exists (the durable tenant id is what `state` binds to, not the slug;
   * see that controller's own header comment). Deliberately just a thin
   * wrapper rather than making `tenantId()` itself public: every OTHER
   * caller in this file is a slug-scoped route already covered by
   * `IntegrationsController`'s class-level admin guard, so keeping the
   * private name signals "internal to this service" for those, while this
   * one path is a genuine external contract.
   */
  async resolveTenantId(slug: string): Promise<string> {
    return this.tenantId(slug);
  }

  /** The deployment's gate on the plain-http opt-in. Optional chaining for the
   * unit specs that build this service with a bare `{}` config stand-in: absent
   * means empty, which refuses the opt-in everywhere. */
  private privateHttpPolicy(): PrivateHttpDeploymentPolicy {
    return this.config.integrationsPrivateHttp ?? { orgIds: [], cidrs: [] };
  }

  /** Whether `config` asks for the plain-http opt-in AND this deployment lets
   * `tenantId` have it; plus the CIDRs every resolved address must fall inside. */
  private plainHttpPrivateFor(
    id: string,
    config: IntegrationConfigValues,
    tenantId: string | undefined,
  ): { allowPlainHttpToPrivate: boolean; allowedPrivateCidrs: readonly string[] } {
    const policy = this.privateHttpPolicy();
    const allowPlainHttpToPrivate =
      addressPolicyForProvider(id) === 'allow-private' &&
      allowsPlainHttpToPrivate(config) &&
      privateHttpEnabledFor(policy, tenantId);
    return { allowPlainHttpToPrivate, allowedPrivateCidrs: policy.cidrs };
  }

  /** A submitted config that turns the opt-in on for an organization this
   * deployment does not list is refused with a message naming why, never
   * silently saved as a setting that can never take effect. */
  private assertPlainHttpPrivatePermitted(tenantId: string, id: string, submitted: IntegrationConfigValues): void {
    if (addressPolicyForProvider(id) !== 'allow-private') return;
    if (!allowsPlainHttpToPrivate(submitted)) return;
    if (!privateHttpEnabledFor(this.privateHttpPolicy(), tenantId)) {
      throw new BadRequestException(PLAIN_HTTP_PRIVATE_NOT_ENABLED);
    }
  }

  /**
   * The fetch a self-hosted provider's `verify()` (save-time check and Test
   * connection) uses: the SAME guarded fetch the resolver gives every real read,
   * so DNS rebinding or a redirect between `checkUrlFields` and the network call
   * cannot reach loopback/metadata. Without this those adapters fall back to the
   * global, unguarded `fetch`. Only the allow-private providers get it; every
   * other adapter's verify is unchanged.
   */
  private verifyFetchFor(
    id: string,
    config: IntegrationConfigValues,
    tenantId: string,
  ): { fetchImpl?: typeof fetch } {
    // specs/20261017-120818-jira-follow-ups (review finding 10): Jira's verify and
    // project check go through the same guarded fetch its client uses.
    if (id === 'jira') return { fetchImpl: this.jiraFetch() };
    if (addressPolicyForProvider(id) !== 'allow-private') return {};
    const allowInsecureHttp = this.config.integrations?.allowInsecureUrls ?? false;
    const { allowPlainHttpToPrivate, allowedPrivateCidrs } = this.plainHttpPrivateFor(id, config, tenantId);
    return {
      fetchImpl: guardedFetch({
        allowInsecureHttp,
        allowPlainHttpToPrivate,
        allowedPrivateCidrs,
        addressPolicy: 'allow-private',
        maxBytes: VERIFY_READ_MAX_BYTES,
        timeoutMs: VERIFY_READ_TIMEOUT_MS,
        classifyAddressOverride: allowInsecureHttp ? devExemptAddressPolicy(classifyAddress) : undefined,
        classifyHostnameOverride: allowInsecureHttp ? devExemptHostnamePolicy(classifyHostname) : undefined,
      }),
    };
  }

  /**
   * specs/106-url-ssrf-boundary (FR-005/FR-006/FR-009, contracts/url-policy-
   * refusal.md): the address/scheme SSRF check for every discovered url-typed
   * (or `urlPolicy: true`) field on `id`'s schema. Called from `configure`,
   * `patchConfig` (M1 fix — this route used to bypass every check entirely),
   * and `healthCheck` (both the wizard-supplied-config path and the
   * empty-config-merged-from-stored path), and from `BuzzConnectionService`
   * (M2 fix — Buzz's own admin route never went through `IntegrationsService`
   * at all, so `relayUrl` was completely unvalidated for address).
   *
   * Public (not private) so `BuzzConnectionService` — which has no adapter
   * registry of its own — can call it directly against the `buzz` adapter's
   * schema. Returns the FIRST refusal found in schema field order, or
   * `undefined` when every guarded field passes or is absent-and-optional. A
   * field absent from `config` is skipped: a required-but-absent field is
   * already refused by `validateConfig` before this ever runs, and an absent
   * optional field cannot name a forbidden address.
   */
  async checkUrlFields(
    id: string,
    config: IntegrationConfigValues,
    /** The organization the config belongs to. Without it the plain-http opt-in is
     * never honoured (Buzz's own call, which is strict-tier anyway, omits it). */
    tenantId?: string,
  ): Promise<UrlPolicyRefusal | undefined> {
    const adapter = this.registry.get(id);
    if (!adapter) return undefined; // an unknown id is refused elsewhere, with its own message
    const fields = findUrlFields(adapter.configSchema);
    if (fields.length === 0) return undefined;

    // Optional chaining: several existing unit specs construct this service
    // with a bare `{}` stand-in for `AppConfigService` (they predate this
    // getter and exercise paths that never touched config before). Fails
    // closed to the strict default (no insecure http) rather than throwing.
    const allowInsecureHttp = this.config.integrations?.allowInsecureUrls ?? false;
    const addressPolicy = addressPolicyForProvider(id);
    // The connection's own admin-set opt-in (`allowPlainHttpPrivate`, a non-secret
    // field on the self-hosted providers only), honoured ONLY for an organization the
    // deployment lists: plain http is then accepted, but only when every resolved
    // address is RFC 1918 private or IPv6 unique-local AND inside the deployment's
    // listed CIDRs. Loopback, link-local/metadata, CGNAT and public stay refused over
    // http. Read from the SAME config being checked (for `patchConfig`, the merged
    // stored+partial config), so the setting and the URL are judged together.
    const { allowPlainHttpToPrivate, allowedPrivateCidrs } = this.plainHttpPrivateFor(id, config, tenantId);
    // R6: widen loopback/private/CGNAT/unique-local ONLY in the local-dev/CI
    // escape hatch — composed with, never a replacement for, the per-provider
    // AddressPolicy tier above (link-local/cloud-metadata is refused by
    // BOTH regardless, per net-policy's own dev-exemption contract).
    const classifyAddressOverride = allowInsecureHttp ? devExemptAddressPolicy(classifyAddress) : undefined;
    const classifyHostnameOverride = allowInsecureHttp ? devExemptHostnamePolicy(classifyHostname) : undefined;

    for (const field of fields) {
      const raw = config?.[field.key];
      if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) continue;
      try {
        await resolveAndValidate(String(raw), {
          allowInsecureHttp,
          allowPlainHttpToPrivate,
          allowedPrivateCidrs,
          addressPolicy,
          classifyAddressOverride,
          classifyHostnameOverride,
        });
      } catch (e) {
        if (e instanceof SafeFetchError) {
          return { error: 'url_refused', field: field.key, reason: urlPolicyReason(e) };
        }
        throw e;
      }
    }
    return undefined;
  }

  /** Provider listing merged with per-tenant configured status + health freshness (NO secret values).
   *
   * FR-017 (T027): reads `store.list()` and NOTHING else. `list()` is Postgres-only
   * by construction, so this endpoint keeps answering through a total secret-manager
   * outage — an operator can still see what is configured and how healthy it was
   * while credentials are unresolvable. Do not add a `store.get()` here to enrich
   * the response: it would couple a read-only listing to the secrets backend and
   * take the integrations page down with it. */
  async listProviders(slug: string, capability?: string) {
    const tenantId = await this.tenantId(slug);
    const stored = await this.store.list(tenantId);
    const now = Date.now();
    // 20260906-204144-data-source-sdk (US5, T066): a source the organization uninstalled
    // from the marketplace has no wizard card. Only telemetry providers are marketplace
    // sources, so a chat/paging/cloud-only provider is never hidden by an install row.
    const uninstalled = this.installs ? await this.installs.uninstalledSourceIds(tenantId) : new Set<string>();
    // The "plain http to a private address" checkbox is offered only to an organization
    // this deployment lists (INTEGRATIONS_PRIVATE_HTTP_ORG_IDS/_CIDRS). Everyone else never
    // sees the field; a direct API call setting it is refused with a clear message.
    const privateHttp = privateHttpEnabledFor(this.privateHttpPolicy(), tenantId);
    const providers = this.registry
      .describe(capability as never)
      .filter((p) => !(uninstalled.has(p.id) && p.capabilities.includes('telemetry')))
      .map((p) => {
      // Feature 046: a provider may now have SEVERAL connections. The
      // provider-level view reports the first (by configuredAt) for backwards
      // compatibility with the existing page, plus the full connection list.
      const connections = stored.filter((c) => c.integrationId === p.id && c.configured);
      const c = connections[0];
      return {
        ...p,
        ...(privateHttp
          ? {}
          : {
              configSchema: {
                ...p.configSchema,
                fields: p.configSchema.fields.filter((f) => f.key !== ALLOW_PLAIN_HTTP_PRIVATE_KEY),
              },
            }),
        configured: connections.length > 0,
        connectionCount: connections.length,
        connections: connections.map(toConnectionView),
        secretKeys: c?.secretKeys ?? [],
        nonSecrets: c?.nonSecrets ?? {},
        lastHealthCheckAt: c?.lastHealthCheckAt ?? null,
        lastHealthStatus: c?.lastHealthStatus ?? null,
        // 'never' until first checked; 'stale' once a passing check ages out (creds expire).
        healthFreshness: healthFreshness(c?.lastHealthCheckAt ?? null, now).freshness,
      };
    });
    return { providers };
  }

  /**
   * 20260906-204144-data-source-sdk (US5, T065): the registry's safe descriptors (schema
   * only, never a secret value), unfiltered by tenant. The marketplace lists every
   * bundled source from this, including the ones an organization has uninstalled.
   */
  describeProviders(capability?: string): IntegrationDescriptor[] {
    return this.registry.describe(capability as never);
  }

  /**
   * The organization's configured connections for one provider. Never a secret value.
   *
   * 604-aws-iam-onboarding (senior design review M2): filters on `configured`, matching
   * `listProviders()`'s existing filter — this method previously did not, so an
   * unconfigured row (an in-progress AWS role-setup draft, `configured:false`) would have
   * appeared here as if it were a real connection. No caller of this method (checked
   * across `apps/core-api/src` and `apps/web/src`) wants an unconfigured row back.
   */
  async listConnections(slug: string, id: string): Promise<{ connections: ConnectionView[] }> {
    const tenantId = await this.tenantId(slug);
    const stored = await this.store.list(tenantId);
    return {
      connections: stored.filter((c) => c.integrationId === id && c.configured).map(toConnectionView),
    };
  }

  /**
   * Persist a provider's config: validate → **verify against the provider** →
   * partition secrets → store (secrets never returned, and never a database
   * column — FR-032).
   *
   * `connectionId` defaults to the reserved `'default'`, which is what every
   * pre-046 caller wrote and what migration 0022 backfilled onto every existing
   * row — so an existing configuration is UPDATED IN PLACE by an unchanged
   * caller, rather than a second connection quietly appearing beside it.
   */
  async configure(
    slug: string,
    id: string,
    config: IntegrationConfigValues,
    options: {
      connectionId?: string;
      label?: string;
      /** 2026-08-17: the acting administrator's account id, for analytics
       * attribution only, never persisted, never authorization. Null/absent
       * degrades to an anonymous event, never an error. */
      actorUserId?: string | null;
      /** True on the platform's own writes (the demo sandbox seed on org
       * creation). Suppresses the `integration.connected` activation event:
       * an auto-seeded sandbox is not a customer connecting telemetry, and
       * counting it would credit every signup with activation. */
      seededByPlatform?: boolean;
      /**
       * Demo sandbox (specs/20261002-124029-practice-rooms): store this connection
       * as one that exists for a single incident room. It is left out of every
       * organization-level listing and is not "the organization connecting
       * telemetry": no activation event, and no `integration.connected` on the
       * bus, which would start an architecture mapping pass over a sandbox.
       */
      scopeIncidentId?: string;
    } = {},
  ) {
    const tenantId = await this.tenantId(slug);
    return this.configureForTenant(tenantId, id, config, options);
  }

  /**
   * The tenant-id-scoped core of `configure()` — everything past slug
   * resolution. Extracted (feature 20260818, T013) so
   * `configureGithubFromCallback()` can share this exact validate → verify →
   * partition → store path from a tenant id it already holds (the verified
   * `state`'s payload), without re-resolving a slug it was never given and
   * was never meant to see — the install callback is deliberately NOT
   * slug-scoped (see `GithubInstallationController`'s header comment).
   */
  private async configureForTenant(
    tenantId: string,
    id: string,
    config: IntegrationConfigValues,
    options: {
      connectionId?: string;
      label?: string;
      actorUserId?: string | null;
      seededByPlatform?: boolean;
      scopeIncidentId?: string;
    } = {},
  ) {
    const adapter = this.registry.get(id);
    if (!adapter) throw new BadRequestException(`unknown integration "${id}"`);
    // 20260906-204144-data-source-sdk (US5, T066): no connection for a source the
    // organization uninstalled; the wizard has no card for it, and a direct call gets
    // told where the switch is rather than a generic validation error.
    if (this.installs && adapter.capabilities.includes('telemetry') && !(await this.installs.isInstalled(tenantId, id))) {
      throw new BadRequestException(`"${id}" is not installed for this organization; install it from the marketplace first`);
    }
    const v = validateConfig(adapter.configSchema, config ?? {});
    if (!v.ok) throw new BadRequestException(`missing required: ${v.missing.join(', ')}`);

    // specs/106-url-ssrf-boundary (FR-005): refused BEFORE anything else —
    // the collision check below and VERIFY_BEFORE_SAVE's real network call
    // must never be reached with a forbidden address.
    this.assertPlainHttpPrivatePermitted(tenantId, id, config ?? {});
    const urlRefusal = await this.checkUrlFields(id, config ?? {}, tenantId);
    if (urlRefusal) throw new BadRequestException(urlRefusal);

    // Epic #640, senior design review M2/S4: any adapter-declared reference
    // check (e.g. PagerDuty's categoryEscalationPolicies) runs AFTER the SSRF
    // boundary above, before anything is persisted. Generic — every other
    // adapter (no `validateReferences` member) is unaffected.
    const referencesRefusal = await adapter.validateReferences?.(config ?? {}, { tenantId, ...(id === 'jira' ? this.verifyFetchFor(id, config ?? {}, tenantId) : {}) });
    if (referencesRefusal) throw new BadRequestException(referencesRefusal);

    const connectionId = options.connectionId ?? DEFAULT_CONNECTION_ID;
    try {
      assertConnectionId(connectionId);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }

    // 604-aws-iam-onboarding (senior design review M3): the reserved AWS role-setup draft
    // id is never a valid target for a real connection write, for ANY provider (no
    // legitimate use of this literal exists) — a direct API call naming it would
    // otherwise silently overwrite the in-progress draft's secrets and flip `configured`
    // back to false out from under it. `assertConnectionId`'s regex alone does not catch
    // this (it accepts underscores), so it is checked explicitly here.
    if (connectionId === AWS_ROLE_DRAFT_CONNECTION_ID) {
      throw new BadRequestException(
        `connection id "${AWS_ROLE_DRAFT_CONNECTION_ID}" is reserved for in-progress AWS role setup and cannot be used directly`,
      );
    }

    // Demo sandbox: a demo run's connection id is reserved for the product (see
    // `isRoomScopedConnectionId`). Only a write that states the room it is for may
    // use one; an administrator route naming it could otherwise re-arm, with
    // credentials of its own choosing, the tombstone that keeps an ended demo room
    // from reading anything.
    if (isRoomScopedConnectionId(connectionId) && !options.scopeIncidentId) {
      throw new BadRequestException(`connection id "${connectionId}" is reserved for a demo sandbox and cannot be used directly`);
    }

    // FR-009: the Datadog cap. A scoping choice, so the refusal says so — an
    // administrator hitting it should learn it is a product decision they can ask
    // to have lifted, not a storage limitation.
    if (SINGLE_CONNECTION_PROVIDERS.has(id)) {
      const existing = (await this.store.list(tenantId)).filter(
        (c) => c.integrationId === id && c.connectionId !== connectionId,
      );
      if (existing.length > 0) {
        throw new BadRequestException(
          `"${id}" is limited to one connection per organization; "${existing[0].connectionId}" is already configured`,
        );
      }
    }

    // FR-027: verified BEFORE anything is persisted. On failure nothing is
    // written — not the row, and not the secret — so a credential that cannot
    // authenticate never becomes a configuration that looks healthy until an
    // incident touches it.
    // 20260906-204144-data-source-sdk (research R6): what verify learned (`HealthResult.data`,
    // the remote source's captured capabilities) is kept and merged into the stored
    // non-secrets below, the same shallow merge `patchConfig` performs.
    let verified: Record<string, unknown> | undefined;
    if (VERIFY_BEFORE_SAVE.has(id)) {
      const check = await this.registry.runHealthCheck(id, config ?? {}, {
        tenantId,
        ...this.verifyFetchFor(id, config ?? {}, tenantId),
      });
      if (check.status !== 'connected') {
        throw new BadRequestException(
          `"${id}" credentials were refused by the provider: ${check.detail ?? 'verification failed'}`,
        );
      }
      verified = check.data;
    }

    const { secrets, nonSecrets } = partitionSecrets(adapter.configSchema, config ?? {});
    await this.store.save(tenantId, {
      integrationId: id,
      connectionId,
      ...(options.label ? { label: options.label } : {}),
      configured: true,
      nonSecrets: verified ? { ...nonSecrets, ...verified } : nonSecrets,
      secretKeys: Object.keys(secrets),
      secrets,
      configuredAt: new Date().toISOString(),
      ...(options.scopeIncidentId ? { scopeIncidentId: options.scopeIncidentId } : {}),
    });

    // Demo sandbox: a room-scoped connection is the product's own write for one
    // demo room. It is not an organization connecting telemetry, so neither the
    // activation event nor the bus event below fires for it.
    if (options.scopeIncidentId) {
      return { integrationId: id, connectionId, label: options.label, configured: true, secretKeys: Object.keys(secrets) };
    }

    // 2026-08-17 activation instrumentation. Fired only AFTER the save, and,
    // for the telemetry/cloud providers, after the provider itself verified the
    // credential above, so this counts genuine connections, never attempts.
    // `auth_mode` is normalized to the AWS adapter's closed vocabulary (every
    // static-credential provider is 'keys'), so no free text can ride it.
    if (!options.seededByPlatform) {
      this.analytics.capture(options.actorUserId ?? null, 'integration.connected', {
        provider: id,
        auth_mode: config?.['authMode'] === 'role' ? 'role' : 'keys',
      });
    }

    // 20260825-architecture-auto-mapping (senior design review M4, research R16): a real
    // domain event, published directly on the bus rather than through the transactional
    // outbox — this method has no open Prisma transaction to hook an outbox write into
    // (`store.save` above isn't itself transactional), and this event's own consumer
    // (`IntegrationConnectedListener`) already treats a missed delivery as an accepted,
    // documented trade-off (the daily scheduled architecture-mapping pass is an unconditional
    // backstop within 24 hours regardless). Fired for EVERY connection change (not gated on
    // `seededByPlatform`, unlike the analytics capture above) so a platform-seeded connection
    // still gets mapped. `IntegrationsModule` does not import `ArchitectureModule` or anything
    // in it — this publish is the entire coupling.
    if (this.bus && (id === 'aws' || id === 'github')) {
      const occurredAt = new Date().toISOString();
      const event: DomainEvent = {
        id: randomUUID(),
        tenantId,
        type: 'integration.connected',
        streamKey: `integration:${id}:${connectionId}`,
        seq: 0,
        actorType: options.actorUserId ? 'human' : 'system',
        actorId: options.actorUserId ?? 'system:integrations',
        payload: { tenantId, integrationId: id, connectionId },
        occurredAt,
      };
      try {
        await this.bus.publish(subjectForEvent(event), event);
      } catch (e) {
        this.logger.warn(`integration.connected publish failed for ${id}/${connectionId} (continuing): ${(e as Error).message}`);
      }
    }

    return { integrationId: id, connectionId, label: options.label, configured: true, secretKeys: Object.keys(secrets) };
  }

  /**
   * Feature 20260818 (T013): resolve an `installationId` to the GitHub
   * account (org login) it belongs to. Called from the install callback
   * BEFORE anything is persisted — this is how the callback learns
   * `orgLogin` without trusting a client-supplied value (data-model.md §1's
   * validation rule: `installationId`/`orgLogin` are written only from a
   * verified GitHub response, never from client input).
   */
  async fetchInstallationOrgLogin(installationId: string): Promise<string> {
    const { login } = await this.githubAppAuth.installationAccount(installationId);
    return login;
  }

  /**
   * Feature 20260818 (T013): the install callback's write path.
   * `installationId`/`orgLogin` come from `GithubInstallationController`
   * ONLY — the verified `state` proves which tenant, and `orgLogin` was just
   * resolved above from GitHub itself, never from the client. Reuses
   * `configureForTenant()`'s validate → verify → store path unchanged: the
   * `github` adapter's `verify()` calls `GET /installation/repositories`
   * with a real installation token, so this doubles as confirmation the
   * installation is actually reachable before the connection is recorded as
   * configured.
   */
  async configureGithubFromCallback(
    tenantId: string,
    config: { installationId: string; orgLogin: string },
  ) {
    return this.configureForTenant(tenantId, 'github', config, {});
  }

  /**
   * Feature 20260818 (research D11, review finding W5): a MERGE-PRESERVING
   * partial update to a connection's non-secret config — `repoMappings`, the
   * incident-trigger rule fields, or any future additive field a provider's
   * config grows beyond its formal `configSchema`.
   *
   * WHY THIS EXISTS SEPARATELY FROM `configure()`: `configure()` builds a
   * brand-new stored entry from exactly the config the caller sent — it does
   * NOT merge with what's already stored. A client that only wants to update
   * `repoMappings` cannot re-send secret values (they are never returned to
   * any client, by design), so calling `configure()` with just
   * `{ repoMappings: [...] }` would silently drop `installationId`/`orgLogin`
   * and, for a `VERIFY_BEFORE_SAVE` provider, fail the pre-save health check
   * against an now-incomplete config. This method reads the stored entry,
   * shallow-merges `partial` into its `nonSecrets`, and re-saves everything
   * else — secrets, `secretKeys`, `configuredAt`, health history — untouched.
   *
   * Deliberately generic (not GitHub-specific): any provider whose config
   * grows fields beyond its `configSchema` gets the same safe update path.
   */
  async patchConfig(
    slug: string,
    id: string,
    connectionId: string,
    partial: IntegrationConfigValues,
  ): Promise<ConnectionView> {
    const tenantId = await this.tenantId(slug);
    const existing = await this.store.get(tenantId, id, connectionId);
    // A room-scoped connection (a demo sandbox, live or ended) is not one of the
    // organization's connections: to every administrator route it does not exist.
    if (!existing?.configured || existing.scopeIncidentId || isRoomScopedConnectionId(connectionId)) {
      throw new NotFoundException(`no configured "${id}" connection "${connectionId}" for this organization`);
    }
    const merged = { ...existing.nonSecrets, ...partial };
    // specs/106-url-ssrf-boundary (senior design review M1): this route used to
    // BYPASS the entire URL check — every url-typed field is non-secret, so it
    // lands exactly in the map this route rewrites, and an admin could save a
    // forbidden address here even after #332 shipped `configure`'s own check.
    // Checked against the MERGED config (existing + partial), the same shape
    // `checkUrlFields` is written against, so a caller cannot smuggle a
    // forbidden address in by omitting it from `partial` and relying on the
    // merge to combine it with an already-stored, previously-valid value —
    // the full merged result is what is actually persisted, and that is what
    // is checked.
    this.assertPlainHttpPrivatePermitted(tenantId, id, partial);
    const urlRefusal = await this.checkUrlFields(id, merged, tenantId);
    if (urlRefusal) throw new BadRequestException(urlRefusal);
    // Epic #640, senior design review M3: this route used to bypass any
    // adapter-declared reference check ENTIRELY (identical bug class to the
    // URL-check bypass #331 already fixed above) — `categoryEscalationPolicies`
    // is a non-secret text field, exactly what this route rewrites unchecked.
    // Checked against the MERGED, SECRET-COMPLETED config: `validateReferences`
    // needs `apiToken` (a secret) to call PagerDuty, and this route never
    // receives a resubmitted secret — mirroring `healthCheck`'s own existing
    // "verify what's stored" merge (`{...stored.nonSecrets, ...stored.secrets}`).
    const adapter = this.registry.get(id);
    const referencesRefusal = await adapter?.validateReferences?.(
      { ...existing.secrets, ...merged },
      { tenantId, ...(id === 'jira' ? this.verifyFetchFor(id, merged, tenantId) : {}) },
    );
    if (referencesRefusal) throw new BadRequestException(referencesRefusal);
    await this.store.save(tenantId, {
      ...existing,
      nonSecrets: merged,
    });
    return toConnectionView({ ...existing, nonSecrets: merged });
  }

  /**
   * FR-024: remove one connection. Its secrets go with it (never orphaned), and
   * reads that named it now fail closed rather than being silently repointed at a
   * different account — which the spec calls the worst outcome available here.
   */
  async removeConnection(slug: string, id: string, connectionId: string): Promise<{ removed: true }> {
    const tenantId = await this.tenantId(slug);
    // A demo run's connection is the product's own (see `isRoomScopedConnectionId`).
    // After the demo ends its row stays as a tombstone, and removing it would let
    // the ended room read the organization's own connections. To this route it does
    // not exist: the answer is the same idempotent one a missing connection gets,
    // and nothing is removed.
    if (isRoomScopedConnectionId(connectionId)) return { removed: true };
    await this.store.remove(tenantId, id, connectionId);
    // specs/20261003-020000-k8s-cluster-agent (FR-002a): removing an agent connection (a cluster,
    // a MySQL agent) revokes its agent token, so an agent still running there is refused at its
    // next call. Every agent integration, not one: found on production 2026-10-04, when a removed
    // MySQL connection's token was still accepted.
    if (isAgentIntegrationId(id)) {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.integrationAgentToken.updateMany({
          where: { tenantId, integrationId: id, connectionId, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
      );
    }
    return { removed: true };
  }

  /** Run a provider health check with wizard-supplied config → connected / failed (approve / deny). */
  async healthCheck(
    slug: string,
    id: string,
    config: IntegrationConfigValues,
    connectionId: string = DEFAULT_CONNECTION_ID,
  ) {
    const tenantId = await this.tenantId(slug);
    // Feature 081 (found live by `landfall connect aws`): a health check naming
    // a SAVED connection with no config used to verify an empty object — the
    // caller cannot re-send a stored config, because its secrets are never
    // returned to any client. With no wizard config supplied, verify what is
    // actually STORED (nonSecrets + secrets, the same merge the credential
    // resolver performs). An unconfigured id keeps the old empty-config path,
    // so a pre-save "Test connection" behaves exactly as before.
    let effective = config ?? {};
    let stored = Object.keys(effective).length === 0 ? await this.store.get(tenantId, id, connectionId) : undefined;
    if (stored?.configured) effective = { ...stored.nonSecrets, ...stored.secrets };
    // specs/106-url-ssrf-boundary (US2, FR-005): the identical check `configure`
    // applies, run against whichever config is EFFECTIVE for this probe — wizard-
    // supplied, or (the "test what's stored" path) the merged stored row — so a
    // probe cannot be used to reach a forbidden address `configure` would refuse.
    // A wizard-supplied config asking for the opt-in on an organization the deployment
    // does not list is refused outright. A STORED config is read the way every real
    // read reads it: the opt-in simply counts as off.
    if (!stored?.configured) this.assertPlainHttpPrivatePermitted(tenantId, id, effective);
    const urlRefusal = await this.checkUrlFields(id, effective, tenantId);
    if (urlRefusal) throw new BadRequestException(urlRefusal);
    const result = await this.registry.runHealthCheck(id, effective, {
      tenantId,
      // specs/20261003-020000-k8s-cluster-agent: a check of a STORED connection says which one
      // (the kubernetes adapter reads that connection's agent liveness); a pre-save check does not.
      ...(stored?.configured ? { connectionId } : {}),
      ...this.verifyFetchFor(id, effective, tenantId),
    });
    const failed = result.status !== 'connected';
    // Read the row BEFORE recording the outcome: it says both whether this
    // connection is configured at all (a pre-save "Test connection" must not
    // email anyone) and what the PREVIOUS outcome/time were — which is the
    // notification throttle state, derived rather than stored (no migration).
    const prior = failed ? (stored ?? (await this.store.get(tenantId, id, connectionId))) : undefined;
    // Record the outcome on a configured connection so the dashboard can flag staleness (019d).
    // No-op for an unconfigured provider (a pre-save "Test connection").
    const checkedAt = new Date().toISOString();
    await this.store.recordHealth(tenantId, id, connectionId, failed ? 'failed' : 'connected', checkedAt);
    if (failed && prior?.configured) {
      await this.notifyStaleIntegration(slug, tenantId, id, connectionId, prior, result.detail ?? null);
    }
    // 20260906-204144-data-source-sdk (research R6): a successful check that learned something
    // (`HealthResult.data`, the remote source's re-captured capabilities) refreshes the stored
    // non-secrets with the same shallow merge `patchConfig` performs. Only a configured row is
    // touched; a pre-save "Test connection" stores nothing.
    if (!failed && result.data && Object.keys(result.data).length > 0) {
      stored = stored ?? (await this.store.get(tenantId, id, connectionId));
      if (stored?.configured) {
        await this.store.save(tenantId, {
          ...stored,
          nonSecrets: { ...stored.nonSecrets, ...result.data },
          lastHealthStatus: 'connected',
          lastHealthCheckAt: checkedAt,
        });
      }
    }
    return result;
  }

  /**
   * "An integration went quiet" (feature 048 follow-up) — email the org's
   * owners/admins when a CONFIGURED connection's health check fails. The
   * template shipped unsent; this is its one sender.
   *
   * Throttled without any stored marker: a send happens on the
   * healthy→failing TRANSITION, or when the connection is still failing and
   * the previous failure was recorded ≥24h ago. A flapping integration
   * re-checked every few minutes therefore emails at most once per day,
   * because every intermediate check refreshes `lastHealthCheckAt` with
   * another 'failed' — the derived state IS the cooldown.
   *
   * Best-effort twice over: lookups are caught here, and MailerService
   * swallows delivery failures — a health check never fails on mail.
   */
  private async notifyStaleIntegration(
    slug: string,
    tenantId: string,
    integrationId: string,
    connectionId: string,
    prior: StoredIntegration,
    detail: string | null,
  ): Promise<void> {
    const stillFailingWithinCooldown =
      prior.lastHealthStatus === 'failed' &&
      prior.lastHealthCheckAt !== undefined &&
      Date.now() - Date.parse(prior.lastHealthCheckAt) < STALE_NOTIFY_COOLDOWN_MS;
    if (stillFailingWithinCooldown) return;
    // specs/20261003-020000-k8s-cluster-agent (S5): the sending half is shared with the
    // cluster agent liveness sweep (`IntegrationStaleNotifier`); the cooldown above stays here.
    await this.staleNotifier.notify({
      slug,
      tenantId,
      integrationId,
      connectionId,
      providerName: this.registry.get(integrationId)?.name ?? integrationId,
      // Name the connection only when it is a named one — "default" is noise.
      connectionName: prior.label ?? (connectionId !== DEFAULT_CONNECTION_ID ? connectionId : null),
      detail,
    });
  }

  // ---- feature 028: egress posture + real provider operations (all server-side;
  // secrets never returned by any read API; real egress is default-OFF) ----

  /**
   * Merge a stored integration's non-secret + secret config into the flat map the
   * adapter operations expect. SERVER-SIDE ONLY — never returned by a controller.
   *
   * FR-015 fail-closed contract (T026 audit). This is the ONE funnel every
   * credential-consuming path goes through — `readOnCall`, `lookupSlackUser`,
   * `ensureSlackChannel` and the comms bridge's `slackConfigResolver` all call
   * it and nothing else reads secrets. It distinguishes exactly two outcomes,
   * and deliberately has no third:
   *
   *   `undefined`  the provider is genuinely NOT configured for this tenant.
   *                Callers translate this into an honest "not configured"
   *                (a simulated channel, a lookup-failed) — never a real
   *                provider call.
   *   throws       the secrets backend is unreachable, or returned a set that
   *                does not carry every key the row says is set. Deliberately
   *                NOT caught here: it must reach the caller as a failure so no
   *                adapter is ever invoked with an empty or partial config.
   *
   * There is intentionally no `catch` and no `?? {}` anywhere on this path — a
   * swallowed error is precisely the fail-OPEN bug FR-015 exists to prevent.
   */
  private async configWithSecrets(
    tenantId: string,
    id: string,
    connectionId?: string,
  ): Promise<IntegrationConfigValues | undefined> {
    // Feature 046 (FR-023): with several connections possible, "which one" is now
    // a real question and it is answered deterministically or refused. The three
    // non-`ok` outcomes all collapse to `undefined` here — the port's documented
    // "the provider is genuinely NOT configured for this tenant" — because that
    // is what every caller of this method already handles safely (an honest
    // lookup-failed, a simulated channel), and because guessing between two Slack
    // workspaces is the same mistake as guessing between two AWS accounts.
    const resolution = resolveConnection(id, await this.store.list(tenantId), connectionId);
    if (resolution.status !== 'ok') {
      if (resolution.status !== 'not-configured') {
        this.logger.warn(`integration "${id}" not resolved for tenant ${tenantId}: ${describeResolution(resolution)}`);
      }
      return undefined;
    }
    const entry = await this.store.get(tenantId, id, resolution.connectionId);
    if (!entry?.configured) return undefined;
    return { ...entry.nonSecrets, ...entry.secrets };
  }

  /** The tenant's egress posture. `realEgressEnabled` is true only when the admin
   * enabled it AND Slack creds exist — default-OFF otherwise (FR-005/SC-004/SC-008).
   *
   * FR-017 (T027): like `listProviders`, this reads `store.list()` only — the
   * `oncall-egress` marker's state is a non-secret, so the posture stays readable
   * during a secrets outage. Note the direction of the failure: an outage cannot
   * turn egress ON (the flag is durable and independent), and any actual send
   * still has to resolve credentials through `configWithSecrets`, which fails
   * closed. */
  async getEgressStatus(slug: string): Promise<EgressStatus> {
    const tenantId = await this.tenantId(slug);
    const list = await this.store.list(tenantId);
    const byId = new Map(list.map((c) => [c.integrationId, c]));
    const slackConfigured = Boolean(byId.get('slack')?.configured);
    const pagerDutyConfigured = Boolean(byId.get('pagerduty')?.configured);
    // 20260905-104436-buzz-acp-integration (senior review finding 2): the "configured" half of
    // the gate used to mean Slack only, so an org with Buzz and no Slack could never post. A
    // Buzz connection counts once the relay has admitted its bot (`membershipVerifiedAt`).
    const buzzEntry = byId.get('buzz');
    const buzzConfigured = Boolean(buzzEntry?.configured && buzzEntry.nonSecrets?.['membershipVerifiedAt']);
    // pluggable-core US4: Teams and Telegram now have real send paths, so a
    // connection to either counts as "configured" for the gate the same way
    // Slack and Buzz do (the Buzz precedent, senior review finding 2). The
    // explicit enable is still required; nothing here turns egress on by itself.
    const teamsConfigured = Boolean(byId.get('teams')?.configured);
    const telegramConfigured = Boolean(byId.get('telegram')?.configured);
    const flag = Boolean(byId.get(EGRESS_FLAG_ID)?.nonSecrets?.['realEgressEnabled']);
    return {
      slackConfigured,
      pagerDutyConfigured,
      buzzConfigured,
      teamsConfigured,
      telegramConfigured,
      realEgressEnabled: (slackConfigured || buzzConfigured || teamsConfigured || telegramConfigured) && flag,
    };
  }

  /** Whether real egress should be used for this tenant (creds + explicit enable). */
  async isRealEgress(slug: string): Promise<boolean> {
    return (await this.getEgressStatus(slug)).realEgressEnabled;
  }

  /**
   * Would a comms send through the adapter `providerId` actually reach that
   * provider for this tenant? (2026-09-28, the Comms tab's line under its
   * button.) `isRealEgress` is not that question: it is true when ANY chat
   * provider is connected, and every chat adapter is then registered, so an
   * org with only Teams would otherwise be told a `#channel` update "goes to
   * #incidents" and then watch Slack fail with "not configured".
   *
   * The answer is the non-secret half of what each adapter resolves at send
   * time, read WITHOUT a secret because the tab polls it:
   *   - `slack` | `teams` | `telegram`: real egress enabled AND exactly one
   *     configured connection for that provider (the `resolveConnection` rule
   *     `configWithSecrets` applies, so two workspaces, which the send path
   *     refuses to guess between, read as not ready);
   *   - `buzz`: the same, and the relay has admitted its bot, as
   *     `getEgressStatus` requires;
   *   - `pagerduty` | `opsgenie`: that provider's OWN write flag (independent
   *     of chat egress, M5) AND exactly one connection, the non-secret half of
   *     `pagerDutyWriteAccessFor`/`opsgenieWriteAccessFor`.
   * Any other id (the dry-run and local-mock adapters, and email, which has no
   * per-tenant connection and is decided by the caller that holds the mail
   * transport) reads false here. The send path still resolves the credentials
   * itself and records a failure when they are gone.
   */
  async commsProviderReady(slug: string, providerId: string): Promise<boolean> {
    const tenantId = await this.tenantId(slug);
    const list = await this.store.list(tenantId);
    const marker = (id: string) => list.find((c) => c.integrationId === id)?.nonSecrets ?? {};
    const resolution = resolveConnection(providerId, list);
    if (resolution.status !== 'ok') return false;
    const entry = list.find((c) => c.integrationId === providerId && c.connectionId === resolution.connectionId);
    switch (providerId) {
      case 'slack':
      case 'teams':
      case 'telegram':
        return Boolean(marker(EGRESS_FLAG_ID)['realEgressEnabled']);
      case 'buzz':
        return Boolean(marker(EGRESS_FLAG_ID)['realEgressEnabled'] && entry?.nonSecrets?.['membershipVerifiedAt']);
      case 'pagerduty':
      case 'opsgenie':
        return Boolean(marker(this.pagingFlagId(providerId))['writeEnabled']);
      // specs/20261017-120818-jira-follow-ups: Jira's own write flag, a field of its
      // connection (review finding 14), and the platform switch.
      case 'jira':
        return entry?.nonSecrets?.['writeEnabled'] === true || entry?.nonSecrets?.['writeEnabled'] === 'true'
          ? await this.jiraPushPlatformEnabled()
          : false;
      default:
        return false;
    }
  }

  /** Admin-only, audited enable/disable of real egress for a tenant (FR-016). The
   * caller (controller) enforces the admin policy + records the audit event. */
  async setRealEgress(slug: string, enabled: boolean): Promise<EgressStatus> {
    const tenantId = await this.tenantId(slug);
    await this.store.save(tenantId, {
      integrationId: EGRESS_FLAG_ID,
      // A marker, not a provider — one row, always the reserved connection.
      connectionId: DEFAULT_CONNECTION_ID,
      configured: true,
      nonSecrets: { realEgressEnabled: enabled },
      secretKeys: [],
      secrets: {},
      configuredAt: new Date().toISOString(),
    });
    return this.getEgressStatus(slug);
  }

  // ---------------------------------------------------------------------------
  // 195-paging-sync: the paging write-enable flag. DELIBERATELY NOT folded into
  // `getEgressStatus`/`isRealEgress` above (senior design review finding M5) —
  // see this feature's research.md R4 for the full reasoning. An org with
  // PagerDuty/Opsgenie configured and NO chat provider configured must still be
  // able to reach a real write once it opts in here; computing this alongside
  // the chat-egress disjunction is exactly the bug that would prevent that.
  // ---------------------------------------------------------------------------

  private pagingFlagId(provider: PagingProviderId): string {
    return `${provider}-write`;
  }

  /** Marker-row read, independent of `getEgressStatus` (M5). Non-secret, so it
   * stays readable during a secrets-backend outage, same posture as
   * `getEgressStatus` itself. */
  async getPagingWriteStatus(slug: string): Promise<PagingWriteStatus> {
    const tenantId = await this.tenantId(slug);
    const list = await this.store.list(tenantId);
    const byId = new Map(list.map((c) => [c.integrationId, c]));
    const pagerDutyConfigured = Boolean(byId.get('pagerduty')?.configured);
    const opsgenieConfigured = Boolean(byId.get('opsgenie')?.configured);
    const pdFlag = byId.get(this.pagingFlagId('pagerduty'));
    const ogFlag = byId.get(this.pagingFlagId('opsgenie'));
    return {
      pagerDuty: {
        configured: pagerDutyConfigured,
        writeEnabled: Boolean(pdFlag?.nonSecrets?.['writeEnabled']),
        writeAsEmail: typeof pdFlag?.nonSecrets?.['writeAsEmail'] === 'string' ? (pdFlag.nonSecrets['writeAsEmail'] as string) : undefined,
      },
      opsgenie: {
        configured: opsgenieConfigured,
        writeEnabled: Boolean(ogFlag?.nonSecrets?.['writeEnabled']),
      },
    };
  }

  /**
   * Admin-only, audited (global `AuditInterceptor`, the `oncall-egress`
   * precedent) enable/disable of paging writes for one provider (FR-004,
   * FR-016, S1). On enable:
   *   1. refuses (`400`) when the tenant has more than one connection for this
   *      provider (S1/R12 — single-connection-only in v1);
   *   2. for PagerDuty, requires `writeAsEmail` and resolves it to a real PD
   *      user id via the read-only `GET /users` endpoint, storing
   *      `writeAsUserId` (M7) — refuses (`400`) when no PD user matches.
   * Never re-entering or re-validating the underlying stored credential's
   * general write scope (R4 — no side-effect-free way to check that).
   */
  async setPagingWriteEnabled(slug: string, provider: PagingProviderId, enabled: boolean, writeAsEmail?: string): Promise<PagingWriteStatus> {
    const tenantId = await this.tenantId(slug);
    if (enabled) {
      const connections = (await this.store.list(tenantId)).filter((c) => c.integrationId === provider);
      if (connections.length > 1) {
        throw new BadRequestException({ error: 'multiple-connections', provider });
      }
      const nonSecrets: Record<string, unknown> = { writeEnabled: true };
      if (provider === 'pagerduty') {
        const email = (writeAsEmail ?? '').trim();
        if (!email) throw new BadRequestException({ error: 'writeAsEmail-required' });
        const config = await this.configWithSecrets(tenantId, 'pagerduty');
        if (!config) throw new BadRequestException({ error: 'pagerduty-not-configured' });
        let resolved: { id: string } | undefined;
        try {
          resolved = await this.pagerDutyAdapter.resolveUserId({ ...config, writeAsEmail: email }, email);
        } catch (e) {
          this.logger.warn(`pagerduty resolveUserId failed for ${slug}: ${(e as Error).message}`);
          resolved = undefined;
        }
        if (!resolved) throw new BadRequestException({ error: 'writeAsEmail-not-found', provider });
        nonSecrets['writeAsEmail'] = email;
        nonSecrets['writeAsUserId'] = resolved.id;
      }
      await this.store.save(tenantId, {
        integrationId: this.pagingFlagId(provider),
        connectionId: DEFAULT_CONNECTION_ID,
        configured: true,
        nonSecrets,
        secretKeys: [],
        secrets: {},
        configuredAt: new Date().toISOString(),
      });
    } else {
      // S8: disabling never touches anything but this flag — no cascading
      // side effect on in-flight drafts (those fail closed at send time
      // instead, per R11) and no automatic re-enable path.
      await this.store.save(tenantId, {
        integrationId: this.pagingFlagId(provider),
        connectionId: DEFAULT_CONNECTION_ID,
        configured: true,
        nonSecrets: { writeEnabled: false },
        secretKeys: [],
        secrets: {},
        configuredAt: new Date().toISOString(),
      });
    }
    return this.getPagingWriteStatus(slug);
  }

  /** The tenant's PagerDuty write access, or an honest reason it's unavailable —
   * bound into `PagerDutyCommsAdapter` by `CommsService.adaptersFor`. */
  async pagerDutyWriteAccessFor(tenantId: string): Promise<PagerDutyWriteAccess> {
    const status = await this.getPagingWriteStatusByTenantId(tenantId, 'pagerduty');
    if (!status.writeEnabled) return { ok: false, reason: 'writes-disabled' };
    const config = await this.configWithSecrets(tenantId, 'pagerduty');
    if (!config) return { ok: false, reason: 'not-configured' };
    const withEmail = { ...config, writeAsEmail: status.writeAsEmail ?? '' };
    const adapter = this.pagerDutyAdapter;
    return {
      ok: true,
      client: {
        acknowledge: (id) => adapter.acknowledge(withEmail, id),
        resolve: (id) => adapter.resolveIncident(withEmail, id),
        addNote: (id, body) => adapter.addNote(withEmail, id, body),
      },
    };
  }

  /** The tenant's Opsgenie write access — mirrors `pagerDutyWriteAccessFor`. */
  async opsgenieWriteAccessFor(tenantId: string): Promise<OpsgenieWriteAccess> {
    const status = await this.getPagingWriteStatusByTenantId(tenantId, 'opsgenie');
    if (!status.writeEnabled) return { ok: false, reason: 'writes-disabled' };
    const config = await this.configWithSecrets(tenantId, 'opsgenie');
    if (!config) return { ok: false, reason: 'not-configured' };
    const adapter = this.registry.get('opsgenie') as OpsgenieIntegrationAdapter | undefined;
    if (!adapter) return { ok: false, reason: 'not-configured' };
    return {
      ok: true,
      client: {
        acknowledge: (id) => adapter.acknowledge(config, id),
        close: (id) => adapter.close(config, id),
        addNote: (id, body) => adapter.addNote(config, id, body),
      },
    };
  }

  // ---------------------------------------------------------------------------
  // specs/20261017-120818-jira-follow-ups: Jira access. Mirrors the paging write
  // access above (review finding 10): the comms adapter and the status sweep get
  // a CLIENT bound to the credential and built on the SSRF-guarded fetch, never
  // the token.
  // ---------------------------------------------------------------------------

  /** The guarded fetch every Jira call uses: the strict public-only tier, with
   * the local-dev exemption (INTEGRATIONS_ALLOW_INSECURE_URL) only outside
   * production, exactly as `checkUrlFields` judges the site URL. */
  private jiraFetch(): typeof fetch {
    const allowInsecureHttp = this.config.integrations?.allowInsecureUrls ?? false;
    return guardedFetch({
      allowInsecureHttp,
      addressPolicy: 'public-only',
      maxBytes: JIRA_READ_MAX_BYTES,
      timeoutMs: JIRA_TIMEOUT_MS,
      classifyAddressOverride: allowInsecureHttp ? devExemptAddressPolicy(classifyAddress) : undefined,
      classifyHostnameOverride: allowInsecureHttp ? devExemptHostnamePolicy(classifyHostname) : undefined,
    });
  }

  /** The platform kill switch (review finding 20). Read on every push, so an
   * operator's SQL takes effect at once. A failed read leaves pushes on: the
   * switch is an emergency stop, never what keeps a push safe (that is the
   * per-message human approval). */
  private async jiraPushPlatformEnabled(): Promise<boolean> {
    try {
      const row = await this.prisma.platformSetting.findUnique({ where: { key: JIRA_PUSH_SETTING_KEY } });
      return row?.value?.trim().toLowerCase() !== 'false';
    } catch {
      return true;
    }
  }

  /** The tenant's Jira connection for reads (the status sweep). */
  async jiraConnectionFor(tenantId: string): Promise<JiraConnectionAccess> {
    const stored = await this.configWithSecrets(tenantId, 'jira');
    if (!stored) return { ok: false, reason: 'not-configured' };
    const read = readJiraConfig(stored);
    if (!read.ok) return { ok: false, reason: 'not-configured' };
    const c = read.config;
    return {
      ok: true,
      client: createJiraClient(c, this.jiraFetch()),
      projectKey: c.projectKey,
      siteUrl: c.siteUrl,
      writeEnabled: c.writeEnabled,
    };
  }

  /** The tenant's Jira WRITE access, or an honest reason it is unavailable:
   * bound into `JiraCommsAdapter` by `CommsService.adaptersFor`, and checked at
   * draft time by `CommsService.assertJiraDraftAllowed`. */
  async jiraWriteAccessFor(tenantId: string): Promise<JiraWriteAccess> {
    const conn = await this.jiraConnectionFor(tenantId);
    if (!conn.ok) return { ok: false, reason: 'not-configured' };
    if (!conn.writeEnabled) return { ok: false, reason: 'writes-disabled' };
    if (!(await this.jiraPushPlatformEnabled())) return { ok: false, reason: 'push-disabled' };
    return { ok: true, client: conn.client, projectKey: conn.projectKey, siteUrl: conn.siteUrl };
  }

  /** Whether Jira is connected and writable, read WITHOUT a secret (the follow-ups
   * list polls it; FR-017 posture: `store.list` only). */
  async jiraStatus(tenantId: string): Promise<JiraStatusView> {
    const list = await this.store.list(tenantId);
    const resolution = resolveConnection('jira', list);
    if (resolution.status !== 'ok') return { connected: false, writeEnabled: false };
    const entry = list.find((c) => c.integrationId === 'jira' && c.connectionId === resolution.connectionId);
    if (!entry?.configured) return { connected: false, writeEnabled: false };
    const ns = entry.nonSecrets ?? {};
    const flag = ns['writeEnabled'] === true || ns['writeEnabled'] === 'true';
    const projectKey = typeof ns['projectKey'] === 'string' && ns['projectKey'] ? ns['projectKey'] : undefined;
    return { connected: true, writeEnabled: flag && (await this.jiraPushPlatformEnabled()), ...(projectKey ? { projectKey } : {}) };
  }

  private async getPagingWriteStatusByTenantId(tenantId: string, provider: PagingProviderId): Promise<{ writeEnabled: boolean; writeAsEmail?: string }> {
    const flag = await this.store.get(tenantId, this.pagingFlagId(provider), DEFAULT_CONNECTION_ID);
    return {
      writeEnabled: Boolean(flag?.nonSecrets?.['writeEnabled']),
      writeAsEmail: typeof flag?.nonSecrets?.['writeAsEmail'] === 'string' ? (flag.nonSecrets['writeAsEmail'] as string) : undefined,
    };
  }

  /**
   * M7's self-authored-echo comparison value — deliberately NOT part of
   * `PagingWriteStatus`/`getPagingWriteStatus`'s return shape, which IS what
   * `GET /o/:slug/integrations/paging-writes` returns verbatim to a war-room
   * member (`contracts/integrations-write-enable.md`: "writeAsUserId is never
   * returned to the client"). This is the one internal caller
   * (`PagerDutyWebhookService.isSelfAuthoredResolve`) that legitimately needs it.
   */
  async getPagerDutyWriteAsUserId(slug: string): Promise<string | undefined> {
    const tenantId = await this.tenantId(slug);
    const flag = await this.store.get(tenantId, this.pagingFlagId('pagerduty'), DEFAULT_CONNECTION_ID);
    const id = flag?.nonSecrets?.['writeAsUserId'];
    return typeof id === 'string' && id ? id : undefined;
  }

  // ---- pluggable-core US4 (research.md R18): capability ports, resolved per
  // tenant from the registry by `Capability`. These replaced the provider-named
  // methods (`readOnCall`, `lookupSlackUser`, `ensureSlackChannel`, …): a caller
  // asks for the CAPABILITY it needs and gets a port already bound to the
  // tenant's own credentials, so FR-018 is a property of the shape. ----

  /** Adapter-backed on-call providers, one per registry adapter that has the read
   * operations (PagerDuty today); built once, keyed by provider id. */
  private readonly adapterOnCallProviders = new Map<string, OnCallProvider>();
  private inMemoryOnCall?: InMemoryOnCallProvider;
  /** Landfall's own schedules (specs/20261017-130858-native-oncall, review #11):
   * registered for every deployment, chosen only by an org's `oncall_source`,
   * never a process default. Built over this service's PrismaService, the one
   * thing it needs, so no module edge is added. */
  private nativeOnCall?: NativeOnCallProvider;

  /**
   * Every on-call provider this deployment can offer. Registry adapters with the
   * `oncall-read` capability AND the read operations back one each; the in-memory
   * provider is offered only when `ONCALL_PROVIDER=memory` selects it (and it
   * refuses to construct in production).
   */
  private onCallProviders(): ReadonlyMap<string, OnCallProvider> {
    const providers = new Map<string, OnCallProvider>();
    for (const d of this.registry.describe('oncall-read')) {
      const adapter = this.registry.get(d.id);
      if (!isOnCallCapableAdapter(adapter)) continue;
      let provider = this.adapterOnCallProviders.get(d.id);
      if (!provider) {
        provider = new PagerDutyOnCallProvider(adapter as OnCallCapableAdapter, (tenantId) => this.configWithSecrets(tenantId, d.id));
        this.adapterOnCallProviders.set(d.id, provider);
      }
      providers.set(d.id, provider);
    }
    if (this.processDefaultOnCallProviderId() === 'memory') {
      this.inMemoryOnCall ??= new InMemoryOnCallProvider(this.config.nodeEnv);
      providers.set('memory', this.inMemoryOnCall);
    }
    this.nativeOnCall ??= new NativeOnCallProvider(this.prisma);
    providers.set(NATIVE_ONCALL_PROVIDER_ID, this.nativeOnCall);
    return providers;
  }

  private processDefaultOnCallProviderId(): string {
    return this.config.oncallProvider ?? 'pagerduty';
  }

  /** The PROCESS-LEVEL default provider — what `ONCALL_PROVIDER` (the DI token) binds. */
  processDefaultOnCallProvider(): OnCallProvider {
    return resolveOnCallProvider({ tenantId: '', processDefault: this.processDefaultOnCallProviderId(), providers: this.onCallProviders() });
  }

  /**
   * The on-call provider answering for ONE tenant. The tenant's own configured
   * provider wins; a tenant whose configured provider is not available here gets
   * `OnCallProviderUnavailableError` naming it, never the process default silently
   * (`resolve-oncall-provider.ts` records the rule and its reasons).
   */
  async onCallProviderFor(slug: string): Promise<{ provider: OnCallProvider; tenantId: string }> {
    const tenantId = await this.tenantId(slug);
    // specs/20261017-130858-native-oncall (R6, review #11): an org that chose
    // Landfall as its on-call source reads Landfall's own schedules, whatever
    // it has connected. Every other org keeps the connection-derived choice.
    const settings = await nativeOrgSettings(this.prisma, tenantId);
    const tenantProviderId =
      settings.source === 'landfall' ? NATIVE_ONCALL_PROVIDER_ID : tenantOnCallProviderId(await this.store.list(tenantId), this.registry);
    const provider = resolveOnCallProvider({
      tenantId,
      tenantProviderId,
      processDefault: this.processDefaultOnCallProviderId(),
      providers: this.onCallProviders(),
    });
    return { provider, tenantId };
  }

  /** The tenant-bound READ port over `onCallProviderFor`. Reads throw
   * `OnCallProviderNotConfiguredError` when the tenant has no credentials for
   * the provider; callers record an honest `lookup-failed`. */
  async onCallReadPort(slug: string, nowMs?: number): Promise<OnCallReadPort> {
    const { provider, tenantId } = await this.onCallProviderFor(slug);
    // `nowMs` lets one sweep tick read every tenant at the same instant
    // (native on-call, review #12); absent, a provider reads its own clock.
    return bindOnCallReadPort(provider, nowMs === undefined ? { tenantId } : { tenantId, nowMs });
  }

  /** The on-call provider the org's connections would choose, ignoring its
   * `oncall_source` setting: what "derived" means on the On-call tab. Null when
   * nothing is connected, or when the connections are ambiguous. */
  async derivedOnCallProviderId(slug: string): Promise<string | null> {
    const tenantId = await this.tenantId(slug);
    try {
      return tenantOnCallProviderId(await this.store.list(tenantId), this.registry) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The tenant-bound chat port for ONE chat provider (`slack` | `teams` |
   * `telegram`; Buzz posts through `relayPort`). Throws `ProviderNotConfiguredError`
   * when the tenant has no configured connection for it, and rethrows a
   * secrets-backend failure untouched (FR-015) — neither is ever a silent
   * fall-through to another tenant or another provider.
   */
  async chatPort(slug: string, providerId: string): Promise<ChatPort> {
    return this.chatPortForTenant(await this.tenantId(slug), providerId);
  }

  /** `chatPort` keyed by tenant id — what the comms adapters' resolvers use, so
   * the port is bound to the SAME tenant the send context names. */
  async chatPortForTenant(tenantId: string, providerId: string): Promise<ChatPort> {
    const adapter = this.registry.get(providerId);
    if (!adapter || !adapter.capabilities.includes('chat')) throw new BadRequestException(`"${providerId}" is not a chat provider`);
    if (!isChatIntegrationAdapter(adapter)) throw new BadRequestException(`chat provider "${providerId}" has no send port`);
    const config = await this.configWithSecrets(tenantId, providerId);
    if (!config) throw new ProviderNotConfiguredError(providerId, tenantId);
    return bindChatPort(adapter, config, tenantId);
  }

  /** `chatPortForTenant`, with "not configured" as `undefined` for the comms
   * adapters (which record it as a failure); any other error still propagates. */
  async chatSendPortFor(tenantId: string, providerId: string): Promise<ChatPort | undefined> {
    try {
      return await this.chatPortForTenant(tenantId, providerId);
    } catch (e) {
      if (e instanceof ProviderNotConfiguredError) return undefined;
      throw e;
    }
  }

  /** The tenant's signed Buzz relay client. Throws `ProviderNotConfiguredError`
   * when Buzz is not connected for the tenant. */
  async relayPort(slug: string): Promise<RelayPort> {
    const tenantId = await this.tenantId(slug);
    const config = await this.buzzConfigResolver()(tenantId);
    if (!config) throw new ProviderNotConfiguredError('buzz', tenantId);
    return this.buzzRelayPort(config);
  }

  /**
   * 20260905-104436-buzz-acp-integration: the tenant's Buzz config-with-secrets for the
   * comms BuzzCommsAdapter, or undefined when Buzz isn't connected (→ the adapter records a
   * failure, never another tenant's key). SERVER-SIDE ONLY, same posture as Slack's.
   */
  buzzConfigResolver(): (tenantId: string) => Promise<BuzzResolvedConfig | undefined> {
    return async (tenantId: string) => {
      const config = await this.configWithSecrets(tenantId, 'buzz');
      if (!config) return undefined;
      const relayUrl = typeof config.relayUrl === 'string' ? config.relayUrl : '';
      const channelId = typeof config.channelId === 'string' ? config.channelId : '';
      const secretKey = typeof config.secretKey === 'string' ? config.secretKey : '';
      if (!relayUrl || !channelId || !secretKey) return undefined;
      return {
        relayUrl: this.buzzRelayUrl(relayUrl),
        channelId,
        secretKey,
        authTag: isAuthTag(config.authTag) ? config.authTag : null,
      };
    };
  }

  /** The relay client one resolved Buzz config signs with — the only place the key is used. */
  buzzRelayPort(config: BuzzResolvedConfig): RelayClient {
    return new FetchRelayClient(config.relayUrl, config.secretKey);
  }

  /** Local dev may point the real adapter at the MockServer relay (T056). Never in production. */
  private buzzRelayUrl(relayUrl: string): string {
    return effectiveRelayUrl(relayUrl, { nodeEnv: this.config.nodeEnv });
  }

  // The PagerDuty reads (`readOnCall` / `readSchedules` / `readEscalationPolicy` /
  // `pagerDutyDefaultEscalationPolicyIds`) are gone: callers use
  // `onCallReadPort(slug)` (pluggable-core US4). No caller outside this feature's
  // ownership needed them, so no delegate is kept.

  /**
   * @deprecated pluggable-core US4 — the comms Slack adapter now takes a
   * `ChatSendPortResolver` over `chatSendPortFor(tenantId, 'slack')`. Kept as a
   * thin delegate because the Testcontainers durability suite
   * (`integration-config-durability.integration-spec.ts`) asserts the FR-015
   * fail-closed contract (and SC-004 cross-tenant isolation) through it by name.
   * SERVER-SIDE ONLY: returns the tenant's config WITH secrets.
   */
  slackConfigResolver(): (tenantId: string) => Promise<IntegrationConfigValues | undefined> {
    return (tenantId: string) => this.configWithSecrets(tenantId, 'slack');
  }

  /**
   * @deprecated pluggable-core US4 — use `chatPort(slug, 'slack').lookupUser(email)`.
   * Kept as a thin delegate because the Testcontainers durability suite
   * (`integration-config-durability.integration-spec.ts`) asserts its FR-015
   * fail-closed behaviour by name. Same contract as before: `undefined` when Slack
   * isn't configured; a secrets-backend failure propagates.
   */
  async lookupSlackUser(slug: string, email: string): Promise<{ userRef?: string; unmatched?: true } | undefined> {
    const port = await this.chatSendPortFor(await this.tenantId(slug), 'slack');
    return port?.lookupUser(email);
  }

  /**
   * The REVERSE of {@link lookupSlackUser} (Landfall Edge US8/T201): a Slack
   * user id → the profile Landfall can match a human by. `undefined` when Slack
   * isn't configured for this tenant; `{unmatched:true}` when the id resolves to
   * no usable profile.
   *
   * ⚠️ IT GOES THROUGH `configWithSecrets` LIKE EVERY OTHER CREDENTIAL-
   * CONSUMING PATH, which is what makes it fail closed: an unconfigured tenant
   * gets `undefined` and NEVER a call made with another tenant's token. The
   * caller (`SlackIdentityService`) turns both outcomes into the same refusal
   * to record a vote — see its header for why that refusal must never be
   * softened into a synthetic identity.
   *
   * ⚠️ THIS DOES NOT WIDEN "Landfall never reads your Slack message history".
   * `users.info` reads ONE profile, for one id a delivery from that workspace
   * just presented, and reads no conversation of any kind. The docs page states
   * that distinction explicitly (T205) rather than leaving the original promise
   * standing unqualified.
   */
  async readSlackUser(slug: string, userId: string): Promise<{ email?: string; displayName?: string; unmatched?: true } | undefined> {
    const tenantId = await this.tenantId(slug);
    const config = await this.configWithSecrets(tenantId, 'slack');
    if (!config) return undefined;
    return this.slackAdapter.readUserById(config, userId, { tenantId });
  }

  /**
   * @deprecated pluggable-core US4 — use `chatPort(slug, 'slack').ensureChannel(args)`.
   * Kept as a thin delegate for the same durability suite as `lookupSlackUser`.
   */
  async ensureSlackChannel(slug: string, args: { incidentId: string; name?: string }): Promise<{ channelRef: string; created: boolean } | undefined> {
    const port = await this.chatSendPortFor(await this.tenantId(slug), 'slack');
    return port?.ensureChannel(args);
  }
}
