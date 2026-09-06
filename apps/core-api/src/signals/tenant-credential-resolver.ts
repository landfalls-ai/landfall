// tenant-credential-resolver.ts — feature 046, FR-001/FR-003.
//
// THE one place a stored per-organization integration configuration becomes a
// credentialed, usable telemetry plugin. Before this feature the equivalent step
// happened in three module-scope factories built from `AppConfigService.aws` /
// `.datadog`, which is exactly why organization A and organization B read the
// same AWS account: there was only one.
//
// Everything about tenant safety here is a property of the KEY, not of a check:
//   * the config read goes through `ConfigStore`, which reads inside `withTenant`
//     so RLS applies (FR-002);
//   * the secret name embeds the tenant id (041), so resolving tenant A can never
//     address tenant B's entry;
//   * the cache key is `(tenantId, integrationId, connectionId)` exactly as
//     FR-010 requires, so no cache hit can cross an organization.
//
// Failure is closed in every direction: an unconfigured source, an ambiguous
// choice between two connections, or a named connection that no longer exists
// each produce a REFUSAL carrying its reason — never a fallback to another
// organization's credentials and never a fallback to a global default (FR-004).

import { effectiveRelayUrl } from '../buzz/relay-url';
import { Injectable } from '@nestjs/common';
import {
  AwsIntegrationAdapter,
  GithubAppAuth,
  readAwsConnection,
  readRemoteSourceConnection,
  resolveConnection,
  describeResolution,
  type ConnectionResolution,
  type ConfigStore,
} from '@landfall/integrations';
import { CapabilitiesResponseSchema, createPluginRegistry, PluginRegistry } from '@landfall/signals';
import { FetchRelayClient } from '@landfall/buzz-bridge';

/**
 * How long a resolved credential may be reused, how long a rotated credential
 * may stay live, and how long plaintext may sit in process memory — FR-010's one
 * number with three meanings, all accepted by the operator.
 *
 * OPERATOR-VISIBLE (FR-011): after rotating a credential, the next read picks it
 * up within this window. A process restart flushes the cache immediately.
 */
export const CREDENTIAL_CACHE_TTL_MS = 60_000;

/** Which stored integration serves which signals source. This map is the ONLY
 * place the two vocabularies meet; a source absent from it is not a telemetry
 * source an organization can configure, and is therefore never offered. */
export const SOURCE_TO_INTEGRATION: Readonly<Record<string, string>> = {
  cloudwatch: 'aws',
  datadog: 'datadog',
  coralogix: 'coralogix',
  // Feature 20260818: GitHub — the first source-control (not telemetry)
  // source through this same seam. Its "credential" is the connection's
  // installationId, resolved against the platform-level GithubAppAuth
  // (research D2) rather than a per-tenant secret, but it's threaded through
  // this exact map like every other source (review finding M2).
  github: 'github',
  // Feature 20260819-121117: Sentry — a plain per-tenant bearer token, same
  // shape as datadog/coralogix.
  sentry: 'sentry',
  // 20260824-otel-collector: Prometheus — the queryable store this feature's own Collector
  // feeds. For this deployment the connection's baseUrl is the compose-internal
  // http://prometheus:9090 (spec.md's Assumptions record this as a dogfooding limitation, not a
  // customer-ready one).
  prometheus: 'prometheus',
  // 20260821-160438-loki: Loki — self-hosted log aggregation, shipped by Promtail. For this
  // deployment the connection's baseUrl is the compose-internal http://loki:3100, same dogfooding
  // limitation as Prometheus's own entry above.
  loki: 'loki',
  // 20260822-124217-grafana: Grafana — datasource-proxy reach to anything the org's own Grafana
  // has configured. For this deployment the connection's baseUrl is the compose-internal
  // http://grafana:3000, same dogfooding limitation as Prometheus's/Loki's own entries above.
  grafana: 'grafana',
  // 20260905-104436-buzz-acp-integration: Buzz — the org's connected channel, read with the
  // server-generated bot key (research.md R8). The first chat source in the catalog.
  buzz: 'buzz',
  // 20260906-204144-data-source-sdk: the deterministic fake source (research R9). Its adapter is
  // registered only under LANDFALL_FAKE_SOURCE=1, so without that flag no connection can exist
  // and this entry offers nothing; with it, the fake reaches a tenant exactly like any source.
  fake: 'fake',
  // 20260906-204144-data-source-sdk (research R6): the generic remote source. One integration,
  // any number of connections, each a hosted service speaking the Landfall Source Protocol; the
  // connection id is what tells two services apart, exactly as two AWS accounts are told apart.
  remote: 'remote-source',
};

/** The reverse of {@link SOURCE_TO_INTEGRATION}. */
export const INTEGRATION_TO_SOURCE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SOURCE_TO_INTEGRATION).map(([source, integration]) => [integration, source]),
);

/** Datadog's default site, matching `DatadogIntegrationAdapter`'s own default,
 * so a pre-046 row that never had a `site` field resolves identically (FR-009). */
const DATADOG_DEFAULT_SITE = 'datadoghq.com';

/**
 * FR-009: the signals plugin reads the SAME stored connection the integrations
 * wizard writes. The plugin wants an `apiBase`; the wizard collects a `site`. The
 * base is therefore DERIVED rather than stored as a second field, which is what
 * lets an existing Datadog configuration survive with no key re-entry and nothing
 * new to fill in. An explicit `apiBase` override wins when present — that is how
 * the simulation harness points at its mock Datadog, now that the process-wide
 * `DATADOG_API_BASE` has stopped being a credential source (FR-028).
 */
export function datadogApiBase(config: Record<string, unknown>): string {
  const override = typeof config.apiBase === 'string' ? config.apiBase.trim() : '';
  if (override) return override;
  const site = typeof config.site === 'string' && config.site.trim() ? config.site.trim() : DATADOG_DEFAULT_SITE;
  return `https://api.${site}`;
}

/**
 * Story #277: mirrors {@link datadogApiBase} exactly. The stored `domain`
 * (already collected by `CoralogixIntegrationAdapter`'s configSchema) is the
 * SAME value `coralogix-adapter.ts`'s own `verify()` derives its host from —
 * this helper and that inline derivation agree by construction.
 */
export function coralogixApiBase(config: Record<string, unknown>): string {
  // 079: the same explicit-override escape hatch datadogApiBase has, for the
  // same reason — it is how a test harness points the TENANT-resolved path at
  // a mock Coralogix. A real customer connection stores only `domain`.
  const override = typeof config.apiBase === 'string' ? config.apiBase.trim() : '';
  if (override) return override;
  const domain = typeof config.domain === 'string' ? config.domain.trim() : '';
  return `https://api.${domain}`;
}

/**
 * Feature 20260819-121117: mirrors {@link datadogApiBase}/{@link
 * coralogixApiBase}'s override-wins shape exactly. Sentry Cloud
 * (`https://sentry.io`) is the default; a self-hosted origin is an explicit
 * override, matching `SentryIntegrationAdapter`'s own `verify()` derivation
 * (they agree by construction). Trailing slash stripped so a self-hosted
 * `https://sentry.acme.com/` cannot produce a doubled `//api/0/...`.
 */
export function sentryApiBase(config: Record<string, unknown>): string {
  const override = typeof config.apiBase === 'string' ? config.apiBase.trim() : '';
  return (override || 'https://sentry.io').replace(/\/+$/, '');
}

/** A successful resolution: one source, one connection, one credentialed registry. */
export interface ResolvedSource {
  status: 'ok';
  source: string;
  integrationId: string;
  connectionId: string;
  /** A registry serving exactly this one source. */
  registry: PluginRegistry;
  /** 079 (FR-013): the member accounts this connection declares, when it is a
   * management-account connection — surfaced so the capability listing can
   * fan each member out as a distinct queryable target. Names only, no
   * credential material. */
  memberAccounts?: Array<{ accountId: string; label?: string }>;
}

/** A refusal, carrying which distinct failure it is. FR-004 requires
 * `not-configured` in particular to be distinguishable from "the provider is
 * down"; 079 adds `unknown-account` — an accountId the connection does not
 * declare is an ERROR, never a fallback (the connection-level refuse-to-guess
 * posture, one level down). */
export interface RefusedSource {
  status:
    | 'not-configured'
    | 'ambiguous'
    | 'unknown-connection'
    | 'unknown-source'
    | 'invalid-config'
    | 'unknown-account'
    // 20260906-204144-data-source-sdk (US5, T066): the organization uninstalled the source
    // from the marketplace. Checked before the cache, so it takes effect on the next read.
    | 'not-installed';
  source: string;
  reason: string;
}

export type SourceResolution = ResolvedSource | RefusedSource;

/**
 * 20260906-204144-data-source-sdk (US5, T066): the marketplace's install-state port,
 * structurally `SourceInstallService`. Keyed by INTEGRATION id (`aws`, `remote-source`),
 * the same key the install rows carry, never by signals source name.
 */
export interface SourceInstallCheck {
  isInstalled(tenantId: string, integrationId: string): Promise<boolean>;
  uninstalledSourceIds(tenantId: string): Promise<Set<string>>;
}

interface CacheEntry {
  value: SourceResolution;
  expiresAt: number;
}

@Injectable()
export class TenantCredentialResolver {
  /**
   * In-process only. FR-010 is explicit that this must NOT be Redis: the shared
   * store holds no plaintext tenant cloud credentials today, and this must not be
   * the change that puts them there. What is cached is the constructed plugin —
   * the plaintext lives inside the SDK client's private fields, where it already
   * lived — so expiry dropping the entry is the whole of FR-012.
   */
  private readonly cache = new Map<string, CacheEntry>();

  /** The capability set, cached under the same bound. Holds no credential — only
   * the names of the sources this organization has configured. */
  private readonly sourceCache = new Map<string, { value: string[]; expiresAt: number }>();

  /** 079: the per-connection rows, cached under the same bound for the same
   * reason — the agent's discovery port consults the listing on every tool
   * call, and this must not become a per-tool-call Postgres read. Names only. */
  private readonly connectionsCache = new Map<
    string,
    { value: Array<{ source: string; connectionId: string; label?: string }>; expiresAt: number }
  >();

  constructor(
    private readonly store: ConfigStore,
    private readonly aws: AwsIntegrationAdapter,
    private readonly now: () => number = Date.now,
    // Feature 20260818: optional (not a positional-arg break for the several
    // spec files that construct this class directly without exercising
    // `github`) — `buildRegistry()`'s github arm refuses cleanly when absent
    // rather than throwing, the same posture `resolve()` already has for any
    // other misconfiguration.
    private readonly githubAppAuth?: GithubAppAuth,
    // The runtime mode for the dev relay override (`buzz/relay-url.ts`), from
    // `AppConfigService.nodeEnv` via the module factory; never read from the
    // environment here. Optional so the spec files that construct this class
    // positionally are untouched; absent means "not production" is NOT assumed:
    // an undefined mode honours the override only when one is set, which is
    // what local dev wants and what production never has.
    private readonly nodeEnv: string | undefined = undefined,
    // 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state. Optional
    // for the same positional-construction reason; absent means every source counts as
    // installed, which is what `resolveInstalled()` says of an organization that never chose.
    private readonly installs?: SourceInstallCheck,
  ) {}

  private static key(
    tenantId: string,
    integrationId: string,
    connectionId: string,
    accountId = '',
  ): string {
    // 079: the member-account dimension rides the key — a management
    // connection's own read and a member-account read are different
    // credential sets and must not share a cache entry.
    return `${tenantId}|${integrationId}|${connectionId}|${accountId}`;
  }

  /** Test/operational hook: drop everything (a restart does the same). */
  clearCache(): void {
    this.cache.clear();
    this.sourceCache.clear();
    this.connectionsCache.clear();
  }

  /**
   * The sources this organization has actually configured — FR-033's capability
   * set. A source is offered only when resolution would succeed, so "offered" and
   * "usable" cannot drift apart. An `ambiguous` source is NOT offered without a
   * named connection, because a read against it would be refused.
   *
   * Cached under the SAME 60-second bound as credential resolution, because the
   * agent's discovery port consults this on every tool call. FR-034's "without a
   * restart — bounded by FR-010's cache" is exactly this.
   */
  async configuredSources(tenantId: string): Promise<string[]> {
    const key = TenantCredentialResolver.key(tenantId, '*sources*', '');
    const hit = this.sourceCache.get(key);
    if (hit && hit.expiresAt > this.now()) return this.installedOnly(tenantId, hit.value, (s) => s);

    const stored = await this.store.list(tenantId);
    const sources: string[] = [];
    for (const [source, integrationId] of Object.entries(SOURCE_TO_INTEGRATION)) {
      const r = resolveConnection(integrationId, stored);
      if (r.status === 'ok') sources.push(source);
    }
    sources.sort();
    this.sourceCache.set(key, { value: sources, expiresAt: this.now() + CREDENTIAL_CACHE_TTL_MS });
    return this.installedOnly(tenantId, sources, (s) => s);
  }

  /**
   * 20260906-204144-data-source-sdk (US5, T066): drop every entry whose source the
   * organization has uninstalled. Applied AFTER the cache on purpose: the cached value is
   * the connection listing (a 60-second bound the operator accepted), while the install
   * flag is read fresh so an uninstall hides the catalog entry on the very next request.
   */
  private async installedOnly<T>(tenantId: string, items: T[], sourceOf: (item: T) => string): Promise<T[]> {
    if (!this.installs || items.length === 0) return items;
    const uninstalled = await this.installs.uninstalledSourceIds(tenantId);
    if (uninstalled.size === 0) return items;
    return items.filter((item) => !uninstalled.has(SOURCE_TO_INTEGRATION[sourceOf(item)] ?? ''));
  }

  /** Every configured connection for a provider (for the integrations UI and for
   * FR-042 inference). Never includes secret values. */
  async connectionsFor(tenantId: string, integrationId: string) {
    return (await this.store.list(tenantId)).filter(
      (c) => c.integrationId === integrationId && c.configured,
    );
  }

  /**
   * 079 (FR-009): every configured TELEMETRY connection, per (source,
   * connection) — the enumeration `listFor` fans out over. This is what fixes
   * the 2-connection collapse: `configuredSources` above answers "which
   * sources resolve UNNAMED", which is the right question for the agent's
   * discover gate but the wrong one for the capability listing — an org with
   * two AWS connections resolves `ambiguous` unnamed and vanished from the
   * listing entirely. Names only, never a secret value; not separately cached
   * (one `store.list` per listing, same as `connectionsFor`).
   */
  async configuredConnections(
    tenantId: string,
  ): Promise<Array<{ source: string; connectionId: string; label?: string }>> {
    const key = TenantCredentialResolver.key(tenantId, '*connections*', '');
    const hit = this.connectionsCache.get(key);
    if (hit && hit.expiresAt > this.now()) return this.installedOnly(tenantId, hit.value, (r) => r.source);

    const stored = await this.store.list(tenantId);
    const rows: Array<{ source: string; connectionId: string; label?: string }> = [];
    for (const [source, integrationId] of Object.entries(SOURCE_TO_INTEGRATION)) {
      for (const c of stored) {
        if (c.integrationId !== integrationId || !c.configured) continue;
        rows.push({ source, connectionId: c.connectionId, ...(c.label ? { label: c.label } : {}) });
      }
    }
    this.connectionsCache.set(key, { value: rows, expiresAt: this.now() + CREDENTIAL_CACHE_TTL_MS });
    return this.installedOnly(tenantId, rows, (r) => r.source);
  }

  /**
   * Resolve one source for one organization, honouring an explicitly requested
   * connection. Cached for {@link CREDENTIAL_CACHE_TTL_MS}.
   *
   * Refusals are cached under the same TTL, deliberately. That is what keeps
   * FR-034 ("configuration changes take effect without a restart") bounded but
   * real, and stops an organization with nothing configured from hitting Postgres
   * once per watcher poll for an answer that will not change.
   */
  async resolve(
    tenantId: string,
    source: string,
    connectionId?: string,
    accountId?: string,
  ): Promise<SourceResolution> {
    const integrationId = SOURCE_TO_INTEGRATION[source];
    if (!integrationId) {
      return { status: 'unknown-source', source, reason: `unknown-source: no telemetry source "${source}"` };
    }

    // 20260906-204144-data-source-sdk (US5, T066): checked BEFORE the cache and never
    // cached itself, so a read already in flight completes on the plugin it resolved
    // while the next read after an uninstall is refused; a reinstall is just as immediate.
    if (this.installs && !(await this.installs.isInstalled(tenantId, integrationId))) {
      return {
        status: 'not-installed',
        source,
        reason: `not-installed: "${integrationId}" is not installed for this organization (install it from the marketplace)`,
      };
    }

    // The cache key must include the REQUESTED connection (and, 079, the
    // requested member account), not the resolved one: a request naming a
    // deleted connection and a request naming none are different questions
    // with different correct answers, and must not share an entry (that would
    // be FR-024's silent repointing, via the cache).
    const key = TenantCredentialResolver.key(tenantId, integrationId, connectionId ?? '', accountId ?? '');
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > this.now()) return hit.value;

    const value = await this.build(tenantId, source, integrationId, connectionId, accountId);
    this.cache.set(key, { value, expiresAt: this.now() + CREDENTIAL_CACHE_TTL_MS });
    return value;
  }

  private async build(
    tenantId: string,
    source: string,
    integrationId: string,
    connectionId: string | undefined,
    accountId: string | undefined,
  ): Promise<SourceResolution> {
    const stored = await this.store.list(tenantId);
    const resolution: ConnectionResolution = resolveConnection(integrationId, stored, connectionId);
    if (resolution.status !== 'ok') {
      return { status: resolution.status, source, reason: describeResolution(resolution) };
    }

    // `get()` fails closed twice over (041): a secrets-backend error propagates,
    // and a successful read missing any key the row says is set is REFUSED rather
    // than handed on as a partial credential set — which would have produced an
    // unauthenticated external call. Deliberately not caught here (FR-005).
    const entry = await this.store.get(tenantId, integrationId, resolution.connectionId);
    if (!entry?.configured) {
      // Raced with a removal between list() and get(). Fail closed.
      return {
        status: 'not-configured',
        source,
        reason: describeResolution({ status: 'not-configured', integrationId }),
      };
    }

    const config = { ...entry.nonSecrets, ...entry.secrets };
    const registry = await this.buildRegistry(source, config, accountId, resolution.connectionId);
    if ('reason' in registry) {
      // 079: an undeclared member account is its own refusal family, not a
      // generic invalid-config — the connection itself is fine; the ADDRESS is
      // wrong, and refusing (never falling back to the management account) is
      // the same posture as `unknown-connection` one level up.
      const status = registry.reason.startsWith('unknown-account') ? 'unknown-account' : 'invalid-config';
      return { status, source, reason: registry.reason };
    }
    return {
      status: 'ok',
      source,
      integrationId,
      connectionId: resolution.connectionId,
      registry: registry.registry,
      ...(registry.memberAccounts ? { memberAccounts: registry.memberAccounts } : {}),
    };
  }

  /** Turn one connection's resolved config into a one-source registry. */
  private async buildRegistry(
    source: string,
    config: Record<string, unknown>,
    accountId?: string,
    // 20260906-204144-data-source-sdk: the resolved connection id, folded into the opaque
    // tenant ref the remote source sends (never the tenant uuid). Only the remote arm reads it.
    connectionId?: string,
  ): Promise<
    | { registry: PluginRegistry; memberAccounts?: Array<{ accountId: string; label?: string }> }
    | { reason: string }
  > {
    if (source === 'cloudwatch') {
      const parsed = readAwsConnection(config);
      if (!parsed.ok) return { reason: `invalid-config: aws connection is unusable — ${parsed.detail}` };
      // 079 (FR-013): an addressed member account must be DECLARED. Refused
      // here, before any STS call — the same "never guess, never fall back"
      // posture as unknown-connection.
      if (accountId && !parsed.value.memberAccounts?.some((m) => m.accountId === accountId)) {
        return { reason: `unknown-account: no member account "${accountId}" is declared on this connection` };
      }
      try {
        // For an assumed role this performs the STS AssumeRole and yields
        // SHORT-LIVED credentials (FR-026b) — chained a second hop for a
        // declared member account (079). Bounded by the 60s cache, so the
        // assumption is re-performed at most once a minute per target.
        const credentials = await this.aws.resolveCredentials(parsed.value, accountId);
        if (!credentials) return { reason: 'invalid-config: aws connection produced no credentials' };
        return {
          registry: createPluginRegistry({
            aws: {
              region: parsed.value.region,
              endpoint: parsed.value.endpoint,
              accessKeyId: credentials.accessKeyId,
              secretAccessKey: credentials.secretAccessKey,
              sessionToken: credentials.sessionToken,
            },
          }),
          // 079: only on the CONNECTION's own resolution (no accountId) — the
          // declared member fan-out for the capability listing. A member-account
          // resolution serves that one account and fans out nothing.
          ...(accountId ? {} : parsed.value.memberAccounts ? { memberAccounts: parsed.value.memberAccounts } : {}),
        };
      } catch (e) {
        return { reason: `invalid-config: aws credentials could not be resolved — ${(e as Error).message}` };
      }
    }

    if (source === 'datadog') {
      const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
      if (!apiKey) return { reason: 'invalid-config: datadog connection has no apiKey' };
      return {
        registry: createPluginRegistry({
          datadog: {
            apiBase: datadogApiBase(config),
            apiKey,
            appKey: typeof config.appKey === 'string' ? config.appKey : '',
          },
        }),
      };
    }

    if (source === 'coralogix') {
      const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
      if (!apiKey) return { reason: 'invalid-config: coralogix connection has no apiKey' };
      return {
        registry: createPluginRegistry({
          coralogix: {
            apiBase: coralogixApiBase(config),
            apiKey,
          },
        }),
      };
    }

    if (source === 'github') {
      const installationId = typeof config.installationId === 'string' ? config.installationId.trim() : '';
      if (!installationId) return { reason: 'invalid-config: github connection has no installationId' };
      if (!this.githubAppAuth) {
        // The platform App itself isn't wired into this resolver instance —
        // never crash the caller for a deployment-level gap; refuse the same
        // way an unconfigured connection refuses.
        return { reason: 'invalid-config: platform GitHub App auth is not available' };
      }
      const auth = this.githubAppAuth;
      return {
        registry: createPluginRegistry({
          github: { getInstallationToken: () => auth.installationToken(installationId) },
        }),
      };
    }

    if (source === 'sentry') {
      const authToken = typeof config.authToken === 'string' ? config.authToken.trim() : '';
      const orgSlug = typeof config.orgSlug === 'string' ? config.orgSlug.trim() : '';
      if (!authToken) return { reason: 'invalid-config: sentry connection has no authToken' };
      if (!orgSlug) return { reason: 'invalid-config: sentry connection has no orgSlug' };
      const projectSlug = typeof config.projectSlug === 'string' ? config.projectSlug.trim() : '';
      return {
        registry: createPluginRegistry({
          sentry: {
            apiBase: sentryApiBase(config),
            authToken,
            orgSlug,
            ...(projectSlug ? { defaultProjectSlug: projectSlug } : {}),
          },
        }),
      };
    }

    if (source === 'prometheus') {
      const baseUrl = typeof config.baseUrl === 'string' ? config.baseUrl.trim() : '';
      if (!baseUrl) return { reason: 'invalid-config: prometheus connection has no baseUrl' };
      const bearerToken = typeof config.bearerToken === 'string' ? config.bearerToken.trim() : '';
      const basicUser = typeof config.basicAuthUsername === 'string' ? config.basicAuthUsername.trim() : '';
      const basicPass = typeof config.basicAuthPassword === 'string' ? config.basicAuthPassword.trim() : '';
      return {
        registry: createPluginRegistry({
          prometheus: {
            baseUrl,
            ...(bearerToken ? { bearerToken } : {}),
            ...(basicUser && basicPass ? { basicAuth: { username: basicUser, password: basicPass } } : {}),
          },
        }),
      };
    }

    if (source === 'loki') {
      const baseUrl = typeof config.baseUrl === 'string' ? config.baseUrl.trim() : '';
      if (!baseUrl) return { reason: 'invalid-config: loki connection has no baseUrl' };
      const tenantId = typeof config.tenantId === 'string' ? config.tenantId.trim() : '';
      const bearerToken = typeof config.bearerToken === 'string' ? config.bearerToken.trim() : '';
      const basicUser = typeof config.basicAuthUsername === 'string' ? config.basicAuthUsername.trim() : '';
      const basicPass = typeof config.basicAuthPassword === 'string' ? config.basicAuthPassword.trim() : '';
      return {
        registry: createPluginRegistry({
          loki: {
            baseUrl,
            ...(tenantId ? { tenantId } : {}),
            ...(bearerToken ? { bearerToken } : {}),
            ...(basicUser && basicPass ? { basicAuth: { username: basicUser, password: basicPass } } : {}),
          },
        }),
      };
    }

    if (source === 'grafana') {
      const baseUrl = typeof config.baseUrl === 'string' ? config.baseUrl.trim() : '';
      if (!baseUrl) return { reason: 'invalid-config: grafana connection has no baseUrl' };
      const serviceAccountToken = typeof config.serviceAccountToken === 'string' ? config.serviceAccountToken.trim() : '';
      if (!serviceAccountToken) return { reason: 'invalid-config: grafana connection has no serviceAccountToken' };
      return {
        registry: createPluginRegistry({
          grafana: { baseUrl, serviceAccountToken },
        }),
      };
    }

    if (source === 'buzz') {
      // 20260905-104436-buzz-acp-integration: the entry appears only once the relay has
      // admitted the bot (`membershipVerifiedAt`) — an unadmitted identity would make every
      // read fail, and "not offered" is more truthful than "offered and failing" (FR-024).
      const relayUrl = typeof config.relayUrl === 'string' ? config.relayUrl.trim() : '';
      const channelId = typeof config.channelId === 'string' ? config.channelId.trim() : '';
      const secretKey = typeof config.secretKey === 'string' ? config.secretKey : '';
      if (!relayUrl || !channelId) return { reason: 'invalid-config: buzz connection has no relayUrl/channelId' };
      if (!secretKey) return { reason: 'invalid-config: buzz connection has no bot identity' };
      if (!config.membershipVerifiedAt) return { reason: 'invalid-config: buzz bot has not been admitted to the channel yet' };
      const effectiveRelay = effectiveRelayUrl(relayUrl, { nodeEnv: this.nodeEnv });
      return {
        registry: createPluginRegistry({
          buzz: {
            channelId,
            // The plugin's reader takes loosely-typed filters; the bridge's client takes RelayFilter.
            relay: { query: (filters) => new FetchRelayClient(effectiveRelay, secretKey).query(filters as never) },
          },
        }),
      };
    }

    if (source === 'fake') {
      // 20260906-204144-data-source-sdk: no credential at all; the only stored value is the seed.
      const seed = typeof config.seed === 'string' ? config.seed.trim() : '';
      return {
        registry: createPluginRegistry({
          fake: seed ? { seed } : {},
        }),
      };
    }

    if (source === 'remote') {
      // 20260906-204144-data-source-sdk (research R6): the connection's stored facts are the
      // URL, the transport, the credential (secrets) and the capabilities captured at verify
      // time. No captured capabilities means the catalog cannot be answered, so the connection
      // is refused rather than probed here: resolution must never reach the network for a
      // listing, and a health check is the way to (re)capture them.
      const parsed = readRemoteSourceConnection(config);
      if (!parsed.ok) return { reason: `invalid-config: remote connection is unusable: ${parsed.detail}` };
      const stored = config.capabilities;
      const sourceName = typeof config.sourceName === 'string' && config.sourceName.trim() ? config.sourceName.trim() : 'remote';
      if (typeof stored !== 'object' || stored === null) {
        return { reason: 'invalid-config: remote connection has no captured capabilities; run a health check' };
      }
      const capabilities = CapabilitiesResponseSchema.safeParse({ source: sourceName, ...(stored as Record<string, unknown>) });
      if (!capabilities.success) {
        return { reason: `invalid-config: remote connection's captured capabilities are unusable: ${capabilities.error.issues[0]?.message ?? 'invalid'}` };
      }
      return {
        registry: createPluginRegistry({
          remote: {
            baseUrl: parsed.value.baseUrl,
            transport: parsed.value.transport,
            ...(parsed.value.bearerToken ? { bearerToken: parsed.value.bearerToken } : {}),
            ...(parsed.value.clientCert ? { clientCert: parsed.value.clientCert } : {}),
            ...(parsed.value.clientKey ? { clientKey: parsed.value.clientKey } : {}),
            capabilities: capabilities.data,
            ...(connectionId ? { connectionId } : {}),
            // A plaintext endpoint is only acceptable outside production, the same gate the
            // integrations wizard applied when it verified this connection.
            insecure: this.nodeEnv !== 'production',
          },
        }),
      };
    }

    return { reason: `unknown-source: no telemetry source "${source}"` };
  }
}
