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
//
// pluggable-core US4 (research R16, review F22): the nine per-source `if (source ===
// 'x')` arms that used to live in `buildRegistry` are gone. Each source's construction
// now lives in its own factory next to its plugin (`libs/signals/src/plugins/<x>/
// factory.ts`), and this class is a LOOKUP: `factories.get(source).buildFrom(nonSecrets,
// secrets, deps)`. What a factory needs from this process (the STS-performing AWS
// credential resolver, the platform GitHub App auth, the dev relay-URL override) is
// handed over as `FactoryDeps`, so the lib never imports core-api.
//
// 20260906-204144-data-source-sdk (US5, T066), rebased onto the factory registry above:
// a resolved source is also checked against the marketplace's per-organization install
// state (`SourceInstallService`) before it is returned `ok`. Deliberately AFTER the
// credential build (not before): an uninstalled source's connection may still be
// present, and the refusal should say `not-installed`, not surface a spurious
// credential failure for a connection that was never the problem. The check is NOT
// cached — the resolution result IS — so an uninstall takes effect on this source's
// very next `resolve()` call even while a still-cached `ok` value for another source
// keeps serving (spec US5 scenario 2).

//
// specs/20261002-124029-practice-rooms (Demo sandbox), three rules and nothing else:
//   R1  `ConfigStore.list()` returns organization-level connections only, so a
//       connection scoped to one incident room (`scopeIncidentId`) is invisible to
//       `configuredSources`, `configuredConnections`, `connectionsFor` and every
//       unnamed read. Nothing in this file had to change for that.
//   R2  A read that carries an incident id and names no connection resolves to that
//       incident's scoped connection, when the incident has one. A room that has
//       scoped connections reads through those and no other.
//   R3  A NAMED connection id resolves a scoped row too, so a widget, whose signed
//       scope carries the connection id and no incident, renders unchanged.
// A demo room stays a demo room after its demo ends. Its scoped row is kept as a
// TOMBSTONE (no secrets, `configured: false`), and R2 triggers on ANY scoped row,
// configured or not: a room that has, or ever had, a scoped connection never
// resolves to the organization's own connections. Once only tombstones are left,
// every read from that room fails closed with "this demo has ended". A named read
// of a tombstone (a widget rendering after End) is refused as an unknown
// connection, the same refusal a removed connection always got.
// An incident with no scoped row, which is every real one, resolves exactly as
// before: same store reads, same cache keys.

import { effectiveRelayUrl } from '../buzz/relay-url';
import { Injectable } from '@nestjs/common';
import {
  allowsPlainHttpToPrivate,
  privateHttpEnabledFor,
  type PrivateHttpDeploymentPolicy,
  AwsIntegrationAdapter,
  GithubAppAuth,
  readAwsConnection,
  resolveConnection,
  describeResolution,
  type ConnectionResolution,
  type ConfigStore,
  type StoredIntegrationWithSecrets,
} from '@landfall/integrations';
import {
  createDefaultSourceFactoryRegistry,
  PluginRegistry,
  SourceConfigError,
  SourcePluginFactoryRegistry,
  type FactoryDeps,
  type AgentRelay,
} from '@landfall/signals';
import { SourceInstallService } from '../marketplace/source-install.service';
import { VendorStatusEntitlementService } from '../vendor-status/vendor-status-entitlement.service';
import type { VendorStatusStorePort } from '@landfall/signals';
// specs/107-url-read-time-revalidation (epic #331): the read-time guard.
import { classifyAddress, classifyHostname, devExemptAddressPolicy, devExemptHostnamePolicy, guardedFetch } from '@landfall/net-policy';

// The api-base helpers moved into the source factories with the arms that used them;
// re-exported so their existing importers (`datadog-migration.spec.ts`, …) are unchanged.
export { datadogApiBase, coralogixApiBase, sentryApiBase } from '@landfall/signals';

/**
 * How long a resolved credential may be reused, how long a rotated credential
 * may stay live, and how long plaintext may sit in process memory — FR-010's one
 * number with three meanings, all accepted by the operator.
 *
 * OPERATOR-VISIBLE (FR-011): after rotating a credential, the next read picks it
 * up within this window. A process restart flushes the cache immediately.
 */
export const CREDENTIAL_CACHE_TTL_MS = 60_000;

/** Which stored integration serves which signals source. Derived from the shipped
 * source factories (each names its `integrationId`) — the ONLY place the two
 * vocabularies meet; a source without a factory is not a telemetry source an
 * organization can configure, and is therefore never offered. This direction is
 * always many-to-one SAFE: several sources may legitimately share one integration
 * (e.g. `cloudwatch`/`guardduty`/`securityhub`/`wafv2` all share `'aws'`, since
 * 627-aws-security-signals) — nothing here assumes uniqueness. */
export const SOURCE_TO_INTEGRATION: Readonly<Record<string, string>> =
  createDefaultSourceFactoryRegistry().sourceToIntegration();

/**
 * Every source id a given integration serves, in registration order. The general,
 * one-to-many accessor — use this whenever the question is "may a token/config for
 * this INTEGRATION legitimately reach this SOURCE", never `INTEGRATION_TO_SOURCE`
 * below, which answers a narrower, single-source question (627-aws-security-signals,
 * senior design review M1).
 */
export function sourcesForIntegration(integrationId: string): string[] {
  return Object.entries(SOURCE_TO_INTEGRATION)
    .filter(([, integration]) => integration === integrationId)
    .map(([source]) => source);
}

/**
 * An integration's designated PRIMARY source, for the handful of call sites that
 * predate any integration serving more than one source and still legitimately need
 * to pick exactly one (`workflow-step-runner.service.ts`, `workflow-config.service.ts`
 * — see their own comments): the workflow step-config UI offers one integration
 * picker with no per-source sub-picker, so "which single plugin does this
 * integration mean" is still the right question for them to ask.
 *
 * NOT built by naively reversing {@link SOURCE_TO_INTEGRATION} (`Object.fromEntries`
 * over its entries is last-write-wins — whichever source happens to be iterated last
 * for a given integration silently becomes "the" source, an accident of registration
 * order, not a decision). Every integration with exactly one source needs no
 * override: that source is trivially primary. An integration with MORE than one
 * source MUST have an explicit entry here, or building this map throws at load time
 * — a boot-time failure, not a silent, order-dependent flip discovered only once a
 * live authorization check or workflow step starts misbehaving (the exact bug a
 * senior design review caught in this feature's first draft, M1).
 */
const PRIMARY_SOURCE_OVERRIDES: Readonly<Record<string, string>> = {
  // 627-aws-security-signals: guardduty/securityhub/wafv2 also share 'aws'. Pinning
  // 'cloudwatch' preserves this map's pre-existing value for every consumer that
  // predates the other three sources — zero behavior change for them.
  aws: 'cloudwatch',
};

/** The "primary" source for each integration — see {@link PRIMARY_SOURCE_OVERRIDES}'s
 * doc comment for what that means and why it exists. Throws at module load if a
 * many-to-one integration has no registered override. */
export const INTEGRATION_TO_SOURCE: Readonly<Record<string, string>> = (() => {
  const byIntegration = new Map<string, string[]>();
  for (const [source, integration] of Object.entries(SOURCE_TO_INTEGRATION)) {
    const sources = byIntegration.get(integration) ?? [];
    sources.push(source);
    byIntegration.set(integration, sources);
  }
  const result: Record<string, string> = {};
  for (const [integration, sources] of byIntegration) {
    if (sources.length === 1) {
      result[integration] = sources[0];
      continue;
    }
    const override = PRIMARY_SOURCE_OVERRIDES[integration];
    if (!override || !sources.includes(override)) {
      throw new Error(
        `INTEGRATION_TO_SOURCE: integration "${integration}" is served by multiple sources ` +
          `(${sources.join(', ')}) with no valid PRIMARY_SOURCE_OVERRIDES entry — add one ` +
          `(tenant-credential-resolver.ts). This map is not built by last-write-wins on purpose.`,
      );
    }
    result[integration] = override;
  }
  return result;
})();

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
 * posture, one level down). 20260906-204144-data-source-sdk adds
 * `not-installed` — the connection and credential are fine, the organization
 * has switched this source off in the marketplace. specs/20260825-vendor-status-watch
 * (senior design review S3) adds `not-entitled` — the source is installed and
 * configured; this organization's plan simply does not carry the feature flag. */
export interface RefusedSource {
  status:
    | 'not-configured'
    | 'ambiguous'
    | 'unknown-connection'
    | 'unknown-source'
    | 'invalid-config'
    | 'unknown-account'
    | 'not-installed'
    | 'not-entitled';
  source: string;
  reason: string;
}

export type SourceResolution = ResolvedSource | RefusedSource;

interface CacheEntry {
  value: SourceResolution;
  expiresAt: number;
}

/** One connection scoped to an incident room. Names only, never a credential. */
export interface ScopedConnection {
  integrationId: string;
  connectionId: string;
  label?: string;
  /** False for a tombstone: the demo has ended and its sandbox is gone. */
  configured: boolean;
}

/** What a read from a room whose demo has ended is told. Fails closed: never the organization's own data. */
export const DEMO_ENDED_REASON =
  'not-configured: this demo has ended and its sandbox is gone. A demo room never reads the organization\'s own connections';

/**
 * How many incident-to-scoped-connection answers are remembered at once. Small on
 * purpose: only incidents being read right now need an entry, an entry is two short
 * strings, and the oldest is dropped when the map is full.
 */
export const SCOPED_CONNECTION_CACHE_MAX = 256;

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

  /**
   * Demo sandbox (R2): which connections are scoped to an incident room, keyed
   * `tenantId|incidentId`. Bounded ({@link SCOPED_CONNECTION_CACHE_MAX}, oldest
   * dropped first) and under the same TTL as everything else here. "This incident
   * has none" is remembered too, because that is the answer for every real
   * incident and it must not cost a Postgres read per signal call. That is safe
   * only because a scoped connection exists from the instant its incident does
   * (it is re-pointed inside the incident's creation transaction), so an incident
   * never gains one later.
   */
  private readonly scopedCache = new Map<string, { value: ScopedConnection[]; expiresAt: number }>();

  constructor(
    private readonly store: ConfigStore,
    private readonly aws: AwsIntegrationAdapter,
    private readonly now: () => number = Date.now,
    // Feature 20260818: optional (not a positional-arg break for the several
    // spec files that construct this class directly without exercising
    // `github`) — the github factory refuses cleanly when absent rather than
    // throwing, the same posture `resolve()` already has for any other
    // misconfiguration.
    private readonly githubAppAuth?: GithubAppAuth,
    // The runtime mode for the dev relay override (`buzz/relay-url.ts`) and the
    // remote source's plaintext-endpoint gate, from `AppConfigService.nodeEnv`
    // via the module factory; never read from the environment here. Optional so
    // the spec files that construct this class positionally are untouched;
    // absent means "not production" is NOT assumed: an undefined mode honours
    // neither override, which is what production wants and what a spec that
    // never sets it gets for free.
    private readonly nodeEnv: string | undefined = undefined,
    // pluggable-core US4: the source factories. `TenantSignalsModule` passes the
    // registry it assembles; a spec constructing this class positionally gets the
    // lib's shipped defaults, which are the same twelve.
    readonly factories: SourcePluginFactoryRegistry = createDefaultSourceFactoryRegistry(),
    // 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state.
    // Optional for the same reason `githubAppAuth` is — a spec constructing this class
    // without it gets the pre-marketplace behaviour (every configured source usable),
    // never a spurious refusal for a check it never asked for.
    private readonly installs?: SourceInstallService,
    // specs/20260825-vendor-status-watch (senior design review S3): the ONE place the
    // `vendor-status-watch` flag is evaluated, shared with the config API and the poll job so
    // the three surfaces research.md R5 names cannot disagree. Optional for the same reason
    // `installs` is — a spec constructing this class without it never refuses a check it never
    // asked for.
    private readonly vendorStatusEntitlement?: VendorStatusEntitlementService,
    // specs/20260825-vendor-status-watch (senior design review S1): the first factory
    // dependency that is a Postgres read port rather than a vendor credential. Optional for the
    // same reason every other dependency here is — `VendorStatusSourceFactory.buildFrom` refuses
    // `SourceConfigError('invalid-config', …)` cleanly when absent, never throws unchecked.
    private readonly vendorStatusStore?: VendorStatusStorePort,
    // The deployment's gate on the per-connection `allowPlainHttpPrivate` opt-in
    // (`AppConfigService.integrationsPrivateHttp`). Absent/empty (the default,
    // and every spec that does not pass it) => the opt-in is off for every
    // tenant: on a multi-tenant cloud a private address is the platform's own
    // network, so only listed organizations, to listed ranges, may use it.
    private readonly privateHttpPolicy?: PrivateHttpDeploymentPolicy,
    // specs/20261003-020000-k8s-cluster-agent (S6): the hand-off to a cluster's agent, for the
    // `kubernetes` factory. Optional like everything above: absent, that factory refuses.
    private readonly agentRelay?: AgentRelay,
  ) {}

  private static key(
    tenantId: string,
    source: string,
    connectionId: string,
    accountId = '',
  ): string {
    // 627-aws-security-signals: keyed by SOURCE, not integrationId (discovered as a
    // real, live-shaped bug via this feature's own test suite, not by inspection —
    // `tenant-plugin-registry.spec.ts`'s multi-source assertions returned FOUR
    // 'cloudwatch'-labeled entries instead of one each of
    // cloudwatch/guardduty/securityhub/wafv2 before this fix). Several sources can
    // share one integration (all four AWS-backed sources share 'aws'), and each
    // needs an INDEPENDENT cached plugin instance. Keying by integrationId alone —
    // this parameter's value before this fix — meant `resolve('guardduty', 'conn')`
    // and `resolve('cloudwatch', 'conn')` computed the IDENTICAL cache key
    // (`t|aws|conn|`) and the second call silently served the FIRST call's cached
    // CloudWatch plugin: the exact "wrong source silently served" shape M1 fixed
    // one layer up, reproduced here by the same root cause (many-to-one
    // integration) at the cache layer instead of the lookup-table layer.
    // 079: the member-account dimension rides the key — a management
    // connection's own read and a member-account read are different
    // credential sets and must not share a cache entry.
    return `${tenantId}|${source}|${connectionId}|${accountId}`;
  }

  /** Test/operational hook: drop everything (a restart does the same). */
  clearCache(): void {
    this.cache.clear();
    this.sourceCache.clear();
    this.connectionsCache.clear();
    this.scopedCache.clear();
  }

  /**
   * feature 091 (GitHub issue #308, epic #307): drop every cached entry that
   * could be stale as a result of a save or removal affecting this
   * `(tenantId, integrationId)`. Registered with the dependency-free
   * `CredentialInvalidationHub` by `TenantSignalsModule`'s resolver factory
   * (never injected into this class itself — see that file and
   * credential-invalidation-hub.ts's header for why).
   *
   * Fans out over every SOURCE the integration serves — via THIS instance's
   * own `sourceMap()`, never the module-level, default-registry-only
   * `sourcesForIntegration()` free function, since a resolver may be
   * constructed with a non-default `SourcePluginFactoryRegistry`
   * (pluggable-core US4) and that free function would silently miss sources
   * on one. This is load-bearing for any integration serving more than one
   * source (e.g. `aws` -> cloudwatch/guardduty/securityhub/wafv2,
   * 627-aws-security-signals): the cache key is `(tenantId, SOURCE,
   * connectionId, accountId)`, not `(tenantId, integrationId, ...)`, so
   * invalidating by integration id alone would match nothing.
   */
  invalidate(tenantId: string, integrationId: string): void {
    const sources = Object.entries(this.sourceMap())
      .filter(([, integration]) => integration === integrationId)
      .map(([source]) => source);
    for (const source of sources) {
      const prefix = `${tenantId}|${source}|`;
      for (const key of this.cache.keys()) {
        if (key.startsWith(prefix)) this.cache.delete(key);
      }
    }
    // Unconditional: any integration change could affect which sources
    // resolve or which connections are listed, and each tenant has at most
    // one entry in each of these two maps (keyed by a fixed sentinel, not by
    // source/connection), so there is nothing to enumerate here.
    this.sourceCache.delete(TenantCredentialResolver.key(tenantId, '*sources*', ''));
    this.connectionsCache.delete(TenantCredentialResolver.key(tenantId, '*connections*', ''));
    // A room-scoped connection was saved or removed: forget which incidents of this
    // organization have one. (At most SCOPED_CONNECTION_CACHE_MAX keys to scan.)
    const scopedPrefix = `${tenantId}|`;
    for (const key of this.scopedCache.keys()) {
      if (key.startsWith(scopedPrefix)) this.scopedCache.delete(key);
    }
  }

  /**
   * Demo sandbox (R2): EVERY connection scoped to this incident room, live ones
   * and tombstones alike (`configured` tells them apart). Empty for every incident
   * that is not, and never was, a demo room. Names only.
   */
  async scopedConnections(tenantId: string, incidentId: string): Promise<ScopedConnection[]> {
    const key = `${tenantId}|${incidentId}`;
    const hit = this.scopedCache.get(key);
    if (hit && hit.expiresAt > this.now()) return hit.value;
    const value = (await this.store.listScoped(tenantId, incidentId)).map((c) => ({
      integrationId: c.integrationId,
      connectionId: c.connectionId,
      ...(c.label ? { label: c.label } : {}),
      configured: c.configured === true,
    }));
    // Re-inserted at the end, so the first key is always the oldest entry.
    this.scopedCache.delete(key);
    while (this.scopedCache.size >= SCOPED_CONNECTION_CACHE_MAX) {
      const oldest = this.scopedCache.keys().next();
      if (oldest.done) break;
      this.scopedCache.delete(oldest.value);
    }
    this.scopedCache.set(key, { value, expiresAt: this.now() + CREDENTIAL_CACHE_TTL_MS });
    return value;
  }

  /** Source id → integration id, over the factories THIS resolver was given. */
  private sourceMap(): Record<string, string> {
    return this.factories.sourceToIntegration();
  }

  /**
   * specs/107-url-read-time-revalidation (epic #331): which {@link
   * AddressPolicy}-equivalent tier a source's REAL read gets — the read-time
   * counterpart to #332's per-provider `checkUrlFields` map
   * (`apps/core-api/src/integrations/integrations.service.ts`'s
   * `ALLOW_PRIVATE_ADDRESS_PROVIDERS`), and deliberately the SAME four
   * sources: Loki/Prometheus/Grafana/remote-source are self-hosted
   * infrastructure an org's own private network legitimately answers on,
   * every real query included — refusing that here would be a silent
   * regression on the main investigation read path the moment DNS re-resolves
   * (or simply on every call, since the tier would otherwise never match).
   */
  private static readonly LAX_ADDRESS_SOURCES = new Set(['loki', 'prometheus', 'grafana', 'remote']);

  /**
   * specs/107-url-read-time-revalidation (senior design review M6):
   * `deps.fetchImpl` reaches every plugin that reads it from `FactoryDeps` —
   * not just the ones a first draft of this story named — so this is an
   * EXPLICIT allow-list of sources this guard actually wraps, sized once
   * (M5) generously enough for a real telemetry read (Loki/Prometheus range
   * queries, Datadog `listLogs`, Coralogix `dataprime/query`, Sentry issue
   * listings routinely exceed `@landfall/net-policy`'s IdP-document-tuned
   * `DEFAULTS`/`SIZE_CAPS`), matching the one number this codebase had
   * already judged adequate for a telemetry-shaped read: remote-source's own
   * `REMOTE_SOURCE_TIMEOUT_MS`/`REMOTE_SOURCE_MAX_RESPONSE_BYTES`
   * (`libs/signals/src/plugins/remote/client.ts`).
   *
   * Deliberately EXCLUDED, each for its own documented reason:
   *   - `github` — dials a hardcoded, already-trusted host
   *     (`api.github.com`); guarding it buys zero SSRF protection while still
   *     inheriting every byte/timeout constraint below, so it is left on the
   *     plugin's own default (`globalThis.fetch`), unchanged.
   *   - `mcp-server` — needs a REAL streaming fetch (SSE, `DELETE` session
   *     teardown); guarded a DIFFERENT way entirely, see
   *     `libs/signals/src/plugins/mcp/factory.ts`'s own header comment.
   *   - every AWS-backed source (`cloudwatch`/`guardduty`/`securityhub`/
   *     `wafv2`) and `buzz`/`vendor-status`/`fake` — none of these plugins
   *     reads `deps.fetchImpl` at all (AWS is guarded by #334's own
   *     DNS-pinned SDK request handler instead), so setting it would be a
   *     silent no-op; left off this list so the list stays an honest
   *     enumeration of what it actually affects.
   */
  private static readonly GUARDED_FETCH_SOURCES = new Set([
    'datadog',
    'loki',
    'prometheus',
    'grafana',
    'coralogix',
    'sentry',
    'remote',
    // 641-cortex-xdr-integration (research.md Decision 6): a plain-`fetch` hosted-SaaS
    // plugin, same class as Datadog/Sentry/Coralogix above — re-validated at read time.
    'cortex-xdr',
  ]);

  /** specs/107-url-read-time-revalidation: generous, telemetry-shaped
   * maxBytes/timeoutMs — NOT `@landfall/net-policy`'s `DEFAULTS`/`SIZE_CAPS`,
   * which are sized for OIDC discovery/JWKS documents (64-256 KiB, 5s) and
   * would silently truncate/time out a real Loki/Prometheus/Datadog/
   * Coralogix/Sentry response (M5). */
  private static readonly TELEMETRY_READ_MAX_BYTES = 8 * 1024 * 1024;
  private static readonly TELEMETRY_READ_TIMEOUT_MS = 30_000;

  /**
   * Whether THIS connection's admin-set `allowPlainHttpPrivate` opt-in applies:
   * only for the self-hosted (allow-private) sources, only when the deployment
   * lists this tenant (and at least one CIDR), and only when the stored
   * non-secret config turns it on. A connection that declares a `transport`
   * other than `http` (the remote source's gRPC form) never gets it: a gRPC
   * channel is not a guarded fetch, so nothing would hold it to a private
   * address, and it must never be made plaintext by this setting.
   */
  private plainHttpPrivateOptIn(
    tenantId: string | undefined,
    source: string,
    nonSecrets: Record<string, unknown> | undefined,
  ): boolean {
    if (!TenantCredentialResolver.LAX_ADDRESS_SOURCES.has(source)) return false;
    if (!privateHttpEnabledFor(this.privateHttpPolicy, tenantId)) return false;
    if (!allowsPlainHttpToPrivate(nonSecrets)) return false;
    const transport = nonSecrets?.['transport'];
    if (transport !== undefined && (typeof transport !== 'string' || transport.trim().toLowerCase() !== 'http')) {
      return false;
    }
    return true;
  }

  private guardedFetchFor(
    source: string,
    nonSecrets?: Record<string, unknown>,
    tenantId?: string,
  ): typeof fetch | undefined {
    if (!TenantCredentialResolver.GUARDED_FETCH_SOURCES.has(source)) return undefined;
    // The SAME dev/CI loopback carve-out #332's write-time `checkUrlFields`
    // composes (`apps/core-api/src/integrations/integrations.service.ts`) —
    // never in production, and never widening anything beyond
    // loopback/private/CGNAT/unique-local (link-local/cloud-metadata is
    // refused regardless — see `@landfall/net-policy`'s own dev-exemption
    // header comment). Without this, a real local Testcontainers/LocalStack
    // stub bound to loopback would be refused by this READ-time guard even
    // though #332 would have accepted the identical address at configure time.
    const allowInsecureHttp = this.nodeEnv !== 'production';
    return guardedFetch({
      allowInsecureHttp,
      // Production's only path to plain http: the connection's own opt-in, honoured
      // only for a deployment-listed tenant, and then only to RFC 1918 private /
      // IPv6 unique-local addresses inside the deployment's listed CIDRs (every
      // redirect hop re-judged). Loopback, metadata, CGNAT and public stay https-only.
      allowPlainHttpToPrivate: this.plainHttpPrivateOptIn(tenantId, source, nonSecrets),
      allowedPrivateCidrs: this.privateHttpPolicy?.cidrs ?? [],
      addressPolicy: TenantCredentialResolver.LAX_ADDRESS_SOURCES.has(source) ? 'allow-private' : 'public-only',
      maxBytes: TenantCredentialResolver.TELEMETRY_READ_MAX_BYTES,
      timeoutMs: TenantCredentialResolver.TELEMETRY_READ_TIMEOUT_MS,
      classifyAddressOverride: allowInsecureHttp ? devExemptAddressPolicy(classifyAddress) : undefined,
      classifyHostnameOverride: allowInsecureHttp ? devExemptHostnamePolicy(classifyHostname) : undefined,
    });
  }

  /** What the factories may need from this process. Built per call (and per
   * SOURCE, specs/107-url-read-time-revalidation — the guard is tuned by
   * which source is being resolved): it closes over nothing but this
   * resolver's own collaborators and holds no credential. */
  private deps(source: string, nonSecrets?: Record<string, unknown>, tenantId?: string): FactoryDeps {
    const aws = this.aws;
    type AwsConnection = Parameters<AwsIntegrationAdapter['resolveCredentials']>[0];
    return {
      aws: {
        read: readAwsConnection,
        resolveCredentials: (conn, memberAccountId) => aws.resolveCredentials(conn as AwsConnection, memberAccountId),
      },
      ...(this.githubAppAuth ? { githubAppAuth: this.githubAppAuth } : {}),
      relayUrl: (configured) => effectiveRelayUrl(configured, { nodeEnv: this.nodeEnv }),
      // The remote source's http client refuses http:// unless this is set. The
      // connection's private-network opt-in lifts that too (http transport only);
      // the guarded fetch below then holds every request to private/unique-local
      // addresses. No other allow-private source's factory reads this flag.
      remoteInsecureAllowed:
        this.nodeEnv !== 'production' || this.plainHttpPrivateOptIn(tenantId, source, nonSecrets),
      ...(this.vendorStatusStore ? { vendorStatusStore: this.vendorStatusStore } : {}),
      ...(this.agentRelay ? { agentRelay: this.agentRelay } : {}),
      ...(() => {
        const fetchImpl = this.guardedFetchFor(source, nonSecrets, tenantId);
        return fetchImpl ? { fetchImpl } : {};
      })(),
    };
  }

  /**
   * The sources this organization has actually configured — FR-033's capability
   * set. A source is offered only when resolution would succeed, so "offered" and
   * "usable" cannot drift apart. An `ambiguous` source is NOT offered without a
   * named connection, because a read against it would be refused. A source the
   * organization has explicitly uninstalled from the marketplace is skipped the
   * same way — configured but switched off reads as not offered.
   *
   * Cached under the SAME 60-second bound as credential resolution, because the
   * agent's discovery port consults this on every tool call. FR-034's "without a
   * restart — bounded by FR-010's cache" is exactly this. The install check
   * itself, added by the marketplace, still reads through on every call (see the
   * header) — only the resolvability sweep above it is cached.
   */
  async configuredSources(tenantId: string): Promise<string[]> {
    const key = TenantCredentialResolver.key(tenantId, '*sources*', '');
    const hit = this.sourceCache.get(key);
    let sources: string[];
    if (hit && hit.expiresAt > this.now()) {
      sources = hit.value;
    } else {
      const stored = await this.store.list(tenantId);
      sources = [];
      for (const [source, integrationId] of Object.entries(this.sourceMap())) {
        const r = resolveConnection(integrationId, stored);
        if (r.status === 'ok') sources.push(source);
      }
      sources.sort();
      this.sourceCache.set(key, { value: sources, expiresAt: this.now() + CREDENTIAL_CACHE_TTL_MS });
    }
    if (!this.installs) return sources;
    const uninstalled = await this.installs.uninstalledSourceIds(tenantId);
    if (uninstalled.size === 0) return sources;
    return sources.filter((source) => !uninstalled.has(this.sourceMap()[source] ?? source));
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
   * (one `store.list` per listing, same as `connectionsFor`). An uninstalled
   * source's connections are skipped for the same reason `configuredSources`
   * skips it — no wizard card, no catalog entry, per organization.
   */
  async configuredConnections(
    tenantId: string,
    /** Demo sandbox: the incident room the listing is for, when there is one. */
    incidentId?: string,
  ): Promise<Array<{ source: string; connectionId: string; label?: string; roomScoped?: boolean }>> {
    // A room with its own scoped connections lists those and nothing else: a demo
    // room reads its sandbox only. A room whose demo has ended (tombstones only)
    // lists nothing at all. Every other incident falls through to the
    // organization's listing below, unchanged.
    if (incidentId) {
      const scoped = await this.scopedConnections(tenantId, incidentId);
      if (scoped.length > 0) {
        const rows: Array<{ source: string; connectionId: string; label?: string; roomScoped?: boolean }> = [];
        for (const [source, integrationId] of Object.entries(this.sourceMap())) {
          for (const c of scoped) {
            if (!c.configured || c.integrationId !== integrationId) continue;
            rows.push({ source, connectionId: c.connectionId, ...(c.label ? { label: c.label } : {}), roomScoped: true });
          }
        }
        return rows;
      }
    }
    const key = TenantCredentialResolver.key(tenantId, '*connections*', '');
    const hit = this.connectionsCache.get(key);
    let rows: Array<{ source: string; connectionId: string; label?: string }>;
    if (hit && hit.expiresAt > this.now()) {
      rows = hit.value;
    } else {
      const stored = await this.store.list(tenantId);
      rows = [];
      for (const [source, integrationId] of Object.entries(this.sourceMap())) {
        for (const c of stored) {
          if (c.integrationId !== integrationId || !c.configured) continue;
          rows.push({ source, connectionId: c.connectionId, ...(c.label ? { label: c.label } : {}) });
        }
      }
      this.connectionsCache.set(key, { value: rows, expiresAt: this.now() + CREDENTIAL_CACHE_TTL_MS });
    }
    if (!this.installs) return rows;
    const uninstalled = await this.installs.uninstalledSourceIds(tenantId);
    if (uninstalled.size === 0) return rows;
    const sourceMap = this.sourceMap();
    return rows.filter((r) => !uninstalled.has(sourceMap[r.source] ?? r.source));
  }

  /**
   * Resolve one source for one organization, honouring an explicitly requested
   * connection. Cached for {@link CREDENTIAL_CACHE_TTL_MS} — EXCEPT the
   * install-state check, which reads through on every call (see the header) so
   * an uninstall refuses the very next read even while the credential build it
   * would have produced stays cached and unused.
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
    /** Demo sandbox (R2): the incident room this read is made for, when the caller knows it. */
    incidentId?: string,
  ): Promise<SourceResolution> {
    const factory = this.factories.get(source);
    if (!factory) {
      return { status: 'unknown-source', source, reason: `unknown-source: no telemetry source "${source}"` };
    }
    const integrationId = factory.integrationId;

    if (this.installs && !(await this.installs.isInstalled(tenantId, integrationId))) {
      return {
        status: 'not-installed',
        source,
        reason: `not-installed: "${source}" has been uninstalled from the marketplace for this organization`,
      };
    }

    // specs/20260825-vendor-status-watch (senior design review S3): checked HERE — before the
    // credential build, same position as the `not-installed` check above — never in
    // `listFor`/`configuredSources` (catalog-listing only, does not gate `invoke()`/tool
    // dispatch) and never in `buildFrom` (no tenant id in its signature, cannot gate). An agent
    // naming a flag-gated source directly is refused the same way an uninstalled source is.
    //
    // GENERIC on purpose: `factory.entitlementFlag`, never `source === '<id>'` — this resolver is
    // a pure registry lookup and stays one (`source-factories.spec.ts` asserts it names no
    // source). `vendor-status` is the only factory declaring this today; a future flag-gated
    // source needs only to declare the same field, not a new branch here.
    if (factory.entitlementFlag && this.vendorStatusEntitlement && !(await this.vendorStatusEntitlement.isEntitled(tenantId, factory.entitlementFlag))) {
      return {
        status: 'not-entitled',
        source,
        reason: `not-entitled: "${source}" is not included in this organization's plan`,
      };
    }

    // Demo sandbox (R2). A room that has its own scoped connections (a demo room's
    // sandbox) reads through those and no other: an unnamed read becomes a read of
    // the room's one connection for this integration, and anything the room does
    // not have is refused rather than answered from the organization's real
    // connections. The rule triggers on ANY scoped row, a tombstone included, so
    // it keeps holding after the demo ends. An incident with no scoped row, every
    // real one, skips this block entirely.
    if (incidentId) {
      const scoped = await this.scopedConnections(tenantId, incidentId);
      if (scoped.length > 0) {
        // Tombstones only: the demo has ended. Named or not, nothing resolves, and
        // above all nothing falls through to the organization's connections.
        const live = scoped.filter((c) => c.configured);
        if (live.length === 0) return { status: 'not-configured', source, reason: DEMO_ENDED_REASON };
        const mine = live.filter((c) => c.integrationId === integrationId).map((c) => c.connectionId);
        if (connectionId === undefined) {
          if (mine.length === 0) {
            return {
              status: 'not-configured',
              source,
              reason: `not-configured: this room reads its own demo sandbox only, and that has no "${integrationId}" connection`,
            };
          }
          if (mine.length > 1) {
            const r: ConnectionResolution = { status: 'ambiguous', integrationId, candidates: [...mine].sort() };
            return { status: 'ambiguous', source, reason: describeResolution(r) };
          }
          connectionId = mine[0];
        } else if (!mine.includes(connectionId)) {
          const r: ConnectionResolution = { status: 'unknown-connection', integrationId, requested: connectionId };
          return { status: 'unknown-connection', source, reason: describeResolution(r) };
        }
      }
    }

    // The cache key must include the REQUESTED connection (and, 079, the
    // requested member account), not the resolved one: a request naming a
    // deleted connection and a request naming none are different questions
    // with different correct answers, and must not share an entry (that would
    // be FR-024's silent repointing, via the cache).
    const key = TenantCredentialResolver.key(tenantId, source, connectionId ?? '', accountId ?? '');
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

    // `get()` fails closed twice over (041): a secrets-backend error propagates,
    // and a successful read missing any key the row says is set is REFUSED rather
    // than handed on as a partial credential set — which would have produced an
    // unauthenticated external call. Deliberately not caught here (FR-005).
    let entry: StoredIntegrationWithSecrets | undefined;
    let resolvedConnectionId: string;
    if (resolution.status === 'ok') {
      resolvedConnectionId = resolution.connectionId;
      entry = await this.store.get(tenantId, integrationId, resolvedConnectionId);
    } else if (resolution.status === 'unknown-connection' && connectionId !== undefined) {
      // Demo sandbox (R3). `list()` holds organization-level connections only, so a
      // NAMED id it does not know may be a connection scoped to one incident room.
      // Only a row that really is scoped is accepted here: anything else keeps the
      // refusal it always got, and nothing is ever picked that was not named.
      const scoped = await this.store.get(tenantId, integrationId, connectionId);
      if (!scoped?.configured || !scoped.scopeIncidentId) {
        return { status: resolution.status, source, reason: describeResolution(resolution) };
      }
      resolvedConnectionId = connectionId;
      entry = scoped;
    } else {
      return { status: resolution.status, source, reason: describeResolution(resolution) };
    }
    if (!entry?.configured) {
      // Raced with a removal between list() and get(). Fail closed.
      return {
        status: 'not-configured',
        source,
        reason: describeResolution({ status: 'not-configured', integrationId }),
      };
    }

    const factory = this.factories.get(source)!;
    const nonSecrets = entry.nonSecrets as Record<string, unknown>;
    // The connection's non-secrets reach the guard: its admin-set
    // `allowPlainHttpPrivate` opt-in decides whether plain http to a private
    // address is allowed on THIS connection's reads.
    const deps = this.deps(source, nonSecrets, tenantId);
    const secrets = entry.secrets as Record<string, string>;
    let registry: PluginRegistry;
    try {
      // The resolved connection rides along for a plugin that must name its own connection
      // at read time (kubernetes: which cluster's agent); every other factory ignores it.
      const plugin = await factory.buildFrom(nonSecrets, secrets, deps, {
        accountId,
        tenantId,
        connectionId: resolvedConnectionId,
      });
      registry = new PluginRegistry();
      registry.register(plugin);
    } catch (e) {
      // 079: an undeclared member account is its own refusal family, not a
      // generic invalid-config — the connection itself is fine; the ADDRESS is
      // wrong, and refusing (never falling back to the management account) is
      // the same posture as `unknown-connection` one level up. Anything that is
      // not a factory refusal (a secrets-backend fault, a bug) still propagates.
      if (e instanceof SourceConfigError) return { status: e.kind, source, reason: e.reason };
      throw e;
    }
    // 079: only on the CONNECTION's own resolution (no accountId) — the declared
    // member fan-out for the capability listing. A member-account resolution
    // serves that one account and fans out nothing.
    const memberAccounts = accountId ? undefined : factory.memberAccounts?.({ ...nonSecrets, ...secrets }, deps);
    return {
      status: 'ok',
      source,
      integrationId,
      connectionId: resolvedConnectionId,
      registry,
      ...(memberAccounts ? { memberAccounts } : {}),
    };
  }
}
