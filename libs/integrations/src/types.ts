// types.ts — the integration framework (feature 018a). One adapter port for every
// third-party provider (paging/chat/telemetry/cloud): a capability set, a config
// schema that DRIVES THE WIZARD, and a verify() health check the UI runs after
// configuration. Real credentials are supplied by a USER at runtime and passed to
// verify(); the framework itself holds none. This module is pure — no real API
// calls; provider adapters implement `verify` against their real API in later waves.

// 627-aws-security-signals: 'security' is the AWS connection's new shared read-scope
// tag for GuardDuty/Security Hub/WAFv2 findings — one tag for all three, per that
// feature's #632 design constraint, not a tag per plugin (research.md R4).
// specs/20261017-120818-jira-follow-ups: 'ticketing' is a work tracker (Jira) that
// follow-ups are pushed to through the comms gate; not a telemetry source.
export type Capability = 'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' | 'source-control' | 'security' | 'ticketing';

/** A single wizard field. `secret` values are stored via the vault path, never echoed. */
export interface ConfigField {
  key: string;
  label: string;
  /** `boolean` renders as a checkbox; its value is sent as `true`/`'true'` (on) or absent/false (off). */
  type: 'text' | 'secret' | 'url' | 'select' | 'boolean';
  required?: boolean;
  help?: string;
  options?: string[]; // for type 'select'
  /**
   * specs/106-url-ssrf-boundary (senior design review S1): marks a field as
   * subject to the address/scheme SSRF check even when its render `type` is
   * NOT `'url'` — e.g. a credential-shaped incoming-webhook URL that is
   * `type: 'secret'` for good reason (never echoed to the client) but is
   * still an admin-supplied network destination Landfall's own server
   * connects to. `findUrlFields` treats `type === 'url' || urlPolicy` as the
   * complete set of fields needing the check, independent of render type.
   */
  urlPolicy?: boolean;
}

export interface IntegrationConfigSchema {
  fields: ConfigField[];
}

/** The result of a health check — what the UI shows as approve (connected) / deny (failed). */
export interface HealthResult {
  ok: boolean;
  status: 'connected' | 'failed';
  detail?: string;
  checkedAt?: string;
  /**
   * 20260906-204144-data-source-sdk (research R6): non-secret facts a successful verify
   * learned that the connection should keep, merged into the stored `nonSecrets` by
   * `IntegrationsService.configureForTenant` and `healthCheck`. The remote source stores the
   * capabilities document it captured; every other adapter leaves this absent.
   */
  data?: Record<string, unknown>;
}

/** Credentials/config the user entered in the wizard (opaque map; secrets included). */
export type IntegrationConfigValues = Record<string, unknown>;

export interface VerifyContext {
  tenantId: string;
  /** Injected fetch (real adapters call their API through it; tests inject a fake). */
  fetchImpl?: typeof fetch;
  /** Injected clock (ms) for adapters that sign time-bound assertions; tests pass a fixed value. */
  nowMs?: number;
  /**
   * specs/20261003-020000-k8s-cluster-agent: which stored connection a health check is
   * about, when it is about a stored one. Only the `kubernetes` adapter reads it (its
   * verify reads the agent's last-seen for that connection rather than probing).
   */
  connectionId?: string;
}

/** The provider adapter port. `verify` calls the REAL provider API with the user's config. */
export interface IntegrationAdapter {
  readonly id: string;
  readonly name: string;
  readonly capabilities: readonly Capability[];
  readonly configSchema: IntegrationConfigSchema;
  /** Path (no leading slash) into the public docs site, e.g. "integrations/coralogix".
   * Absent when no setup guide has been written yet — the UI simply omits the link. */
  readonly docsPath?: string;
  verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult>;
  /**
   * Epic #640 (classification-aware routing), senior design review M2/M3/M4
   * (research.md R0/R4). An OPTIONAL, generic save-time check for any field
   * whose value names a reference into the live provider (a policy id, a
   * project key, …) that should resolve to something real before being
   * persisted — distinct from `verify()` (an overall credential health check)
   * and from `VERIFY_BEFORE_SAVE` (`integrations.service.ts`, which fails
   * closed on ANY non-`connected` result). A `validateReferences`
   * implementation should treat a transient/network failure as "could not
   * verify this tick" (return `undefined`, never block the save) and reject
   * only on a genuine, definitive not-found — see `pagerduty-adapter.ts`'s
   * implementation for the concrete pattern.
   *
   * `IntegrationsService.configureForTenant` AND `patchConfig` both call this
   * when present, immediately AFTER the existing `checkUrlFields` SSRF check,
   * and neither calls it when absent — every other existing adapter is
   * unaffected.
   *
   * @returns `undefined` when every reference resolves (or there is nothing
   *   to check); a human-readable rejection reason otherwise.
   */
  validateReferences?(config: IntegrationConfigValues, ctx: VerifyContext): Promise<string | undefined>;
}

/** Safe, listable view of an adapter — schema + capabilities, NEVER any secret value. */
export interface IntegrationDescriptor {
  id: string;
  name: string;
  capabilities: readonly Capability[];
  configSchema: IntegrationConfigSchema;
  docsPath?: string;
}
