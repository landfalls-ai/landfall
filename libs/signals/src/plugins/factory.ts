// factory.ts — the SourcePluginFactory port (specs/20260906-202137-pluggable-core, US4,
// research R16, contracts/phase-2-ports.md).
//
// Before this feature a telemetry source was wired in TWO per-source chains: the nine
// `if (source === 'x')` arms in core-api's `tenant-credential-resolver.ts` (stored
// config + secrets → a credentialed plugin) and the `if (config.x) registry.register(new
// XPlugin(...))` ladder in `proxy.ts`'s `createPluginRegistry`. Adding a source meant
// editing both. Each source now ships one factory next to its plugin, carrying the zod
// schema for its stored configuration, `buildFrom` (moved verbatim from the resolver
// arm) and `create` (the proxy ladder's constructor call). Both chains iterate a
// `SourcePluginFactoryRegistry` instead.
//
// A factory holds NO credential and NO core-api object: anything a construction needs
// from the host (the AWS credential resolver that performs STS AssumeRole, the platform
// GitHub App auth, the dev relay-URL override) arrives through `FactoryDeps`, so the lib
// never imports core-api.

import type { ZodType } from 'zod';
import type { SourcePlugin } from './plugin';
import type { VendorStatusStorePort } from './vendor-status/store-port';
import type { AgentRelay } from './kubernetes/relay';

/** Short-lived AWS credentials the CloudWatch plugin is handed (never stored). */
export interface AwsStaticCredentialsLike {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

/** The subset of a parsed AWS connection the cloudwatch factory reads. */
export interface AwsConnectionLike {
  region: string;
  endpoint?: string;
  memberAccounts?: Array<{ accountId: string; label?: string }>;
}

/**
 * How the cloudwatch factory turns a stored AWS connection into credentials. Core-api
 * wires `read` to `readAwsConnection` and `resolveCredentials` to
 * `AwsIntegrationAdapter.resolveCredentials` (the STS AssumeRole hop, chained a second
 * hop for a declared member account). Method syntax on purpose: the host's
 * implementation is typed over its own richer connection type, and TS's method
 * bivariance lets it satisfy this narrower port without a cast.
 */
export interface AwsCredentialSource {
  read(config: Record<string, unknown>): { ok: true; value: AwsConnectionLike } | { ok: false; detail: string };
  resolveCredentials(conn: AwsConnectionLike, memberAccountId?: string): Promise<AwsStaticCredentialsLike | undefined>;
}

/** Everything a factory may need from the host process. Every field is optional: a
 * factory whose dependency is absent REFUSES (throws {@link SourceConfigError}) the same
 * way it refuses a bad configuration, never crashes the caller. */
export interface FactoryDeps {
  /** Injected fetch for the HTTP plugins (tests); defaults to the global. */
  fetchImpl?: typeof fetch;
  /** Injected clock. */
  now?: () => number;
  /** cloudwatch: the AWS connection parser + credential resolver. */
  aws?: AwsCredentialSource;
  /** github: the platform-level App auth that mints installation tokens on demand. */
  githubAppAuth?: { installationToken(installationId: string): Promise<string> };
  /** buzz: maps the stored relay URL to the effective one (the dev override lives in
   * core-api's `buzz/relay-url.ts`; identity when absent). */
  relayUrl?: (configured: string) => string;
  /** remote (20260906-204144-data-source-sdk): whether a plaintext http:// / grpc://
   * endpoint is accepted. Derived from `AppConfigService.nodeEnv !== 'production'`, the
   * same "outside production only" gate the wizard's own health check applied. */
  remoteInsecureAllowed?: boolean;
  /** vendor-status (specs/20260825-vendor-status-watch, senior design review S1): the first
   * plugin reading Postgres directly rather than a vendor API. Core-api wires this to
   * `VendorStatusReadStoreService` (Prisma + `withTenant`, no dependency on `TriggersModule`).
   * Absent means the factory refuses `SourceConfigError('invalid-config', …)`, the same posture
   * every other factory takes for a missing dependency. */
  vendorStatusStore?: VendorStatusStorePort;
  /** kubernetes (specs/20261003-020000-k8s-cluster-agent, senior design review M3): the hand-off
   * to a cluster's agent, which dials out to Landfall and long-polls for work. Core-api binds it
   * in every process that resolves plugins (core-api and the background-worker). Absent means
   * the factory refuses, like every other missing dependency. */
  agentRelay?: AgentRelay;
}

/** Per-build addressing that is not part of the stored configuration. */
export interface BuildTarget {
  /** cloudwatch (079, FR-013): a declared member account to reach instead of the
   * connection's own account. */
  accountId?: string;
  /** The tenant and the RESOLVED connection the build is for. Only a source whose plugin must
   * name its own connection at read time reads these (kubernetes: which cluster's agent). */
  tenantId?: string;
  connectionId?: string;
}

/**
 * A refusal raised by `buildFrom`. `kind` maps onto the resolver's refusal families:
 * `invalid-config` (the stored connection is unusable) or `unknown-account` (the
 * connection is fine, the ADDRESS is wrong). `reason` is the operator-visible message,
 * already prefixed with the kind, exactly as the resolver arms produced it.
 */
export class SourceConfigError extends Error {
  constructor(
    readonly kind: 'invalid-config' | 'unknown-account',
    detail: string,
  ) {
    super(`${kind}: ${detail}`);
    this.name = 'SourceConfigError';
  }
  get reason(): string {
    return this.message;
  }
}

/**
 * One telemetry source's factory. `C` is the plugin's own constructor config (the type
 * `createPluginRegistry`'s `SignalsProxyConfig` carries under `proxyKey`).
 */
export interface SourcePluginFactory<C = unknown> {
  /** The plugin's `source` id, e.g. `cloudwatch`. */
  readonly sourceId: string;
  /** The `IntegrationAdapter.id` whose stored connection this source reads. */
  readonly integrationId: string;
  /** Key under `SignalsProxyConfig` for the already-typed plugin config. */
  readonly proxyKey: string;
  /** The zod schema of the stored connection (non-secrets merged with secrets). Its
   * messages are the operator-visible refusal reasons. */
  readonly credentialSchema: ZodType;
  /**
   * Stored connection → a credentialed plugin. Throws {@link SourceConfigError} on a
   * refusal. May be async (cloudwatch performs STS here).
   */
  buildFrom(
    config: Record<string, unknown>,
    secrets: Record<string, string>,
    deps: FactoryDeps,
    target?: BuildTarget,
  ): SourcePlugin | Promise<SourcePlugin>;
  /** Already-typed plugin config → plugin (the old proxy ladder's constructor call). */
  create(pluginConfig: C, deps?: FactoryDeps): SourcePlugin;
  /** A trusted plain-text hint about the connection for the agent's opening narrative. */
  contextHint?(config: Record<string, unknown>): string | undefined;
  /**
   * specs/20260825-vendor-status-watch (senior design review S3): the `FlagsService` key that
   * gates this source's resolution, when it has one. The resolver checks this GENERICALLY (never
   * `if (source === '<id>')` — a hard architectural invariant this codebase tests for,
   * `source-factories.spec.ts`'s "the resolver names no source" check), so a future flag-gated
   * source needs only to declare this field, not a new branch in `TenantCredentialResolver`.
   */
  readonly entitlementFlag?: string;
  /**
   * specs/20261003-020000-k8s-cluster-agent (task S8, senior design review M1): this source is
   * visible and queryable for an incident ONLY while it is involved in that incident (an open
   * `cluster.involved` for the connection, no later `cluster.uninvolved`, the incident not
   * resolved), and never outside an incident. Read generically by core-api's signals service,
   * never as `source === '<id>'`. A separate rule from the room's attached sources: it gates
   * this source alone and leaves every other source in the room as it is.
   */
  readonly requiresInvolvement?: boolean;
  /** The member accounts a (management) connection declares, for the capability fan-out. */
  memberAccounts?(config: Record<string, unknown>, deps: FactoryDeps): Array<{ accountId: string; label?: string }> | undefined;
}

/** Merge the stored halves and validate them; the first issue's message is the refusal. */
export function parseStoredConfig<T>(
  schema: ZodType<T>,
  config: Record<string, unknown>,
  secrets: Record<string, string>,
): T {
  const result = schema.safeParse({ ...config, ...secrets });
  if (result.success) return result.data;
  const first = result.error.issues[0];
  throw new SourceConfigError('invalid-config', first?.message ?? 'connection is unusable');
}

/** `z.string()` that mirrors the resolver arms' `typeof x === 'string' ? x.trim() : ''`
 * shape — a non-string reads as absent rather than as a type error. */
export function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
