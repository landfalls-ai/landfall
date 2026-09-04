// Raw signal model (feature 002, US2 — RAW-data plugins).
//
// The corrected US2 design does NOT normalize provider data. A plugin returns
// the provider's RAW native response wrapped only in a thin provenance envelope
// (`RawResult`). There is deliberately NO cross-provider `MetricSeries` /
// `LogEntry` / `ChangeEvent` normalization: a provider changing its data shape
// must not break the platform; feature 003's generated code adapts to the raw
// shape. See contracts/signals-query.md and data-model.md.

/**
 * The provenance envelope every plugin read returns. `raw` is the provider's
 * native response, **verbatim and un-normalized**; the rest is provenance for
 * audit/replay and graceful-degradation state.
 */
export interface RawResult<T = unknown> {
  /** The plugin that served the read, e.g. `cloudwatch` | `datadog`. */
  source: string;
  /** The provider operation invoked, e.g. `getMetricStatistics` | `queryMetrics`. */
  operation: string;
  /** The params passed to the operation (for provenance/audit/replay). */
  params: Record<string, unknown>;
  /** When the read completed (RFC3339). */
  fetchedAt: string;
  /** The provider's RAW native response — verbatim, un-normalized. */
  raw: T;
  /** True when the source failed / was unavailable (graceful degradation, FR-010). */
  partial?: boolean;
  /** What went wrong, present only when `partial` (never a silent empty result). */
  error?: string;
}

/**
 * A read request to a source plugin — **no normalization**. The caller passes
 * the provider operation + provider-shaped params; the tenant is implicit from
 * the caller context.
 */
export interface PluginInvocation {
  /** The plugin to route to, e.g. `cloudwatch` | `datadog`. */
  source: string;
  /** The provider read operation, e.g. `getMetricStatistics`, `filterLogEvents`. */
  operation: string;
  /** Operation-specific, provider-shaped params. */
  params: Record<string, unknown>;
}

/**
 * A descriptor advertised by a plugin for one read operation, used by the
 * registry's `list()` so a caller (or feature 003's agent) can discover the
 * available operations and how to shape their params. Hints only — the platform
 * does not validate or reshape the provider payload.
 */
export interface OperationDescriptor {
  /** The operation name to pass to `invoke`, e.g. `getMetricStatistics`. */
  operation: string;
  /** One-line description of what the operation reads. */
  description: string;
  /** Brief per-param hints (`paramName` → hint), advisory only. */
  params: Record<string, string>;
  /** Feature 20260904-130050: how this operation names its time-range params, when it
   * takes a window (see `model/window.ts`'s static table, which is the source of truth). */
  window?: import('./window').WindowSpec;
}

/**
 * The minimal tenant/caller context every plugin invocation is scoped to and
 * audited under. Carries no credentials — the credential-proxy owns those.
 */
export interface TenantContext {
  tenantId: string;
  actorId: string;
  /**
   * Feature 046 (FR-023): WHICH of the organization's connections for this
   * provider the read means, when it has more than one (e.g. two AWS accounts).
   *
   * Optional, and absent is not "pick one" — with several connections configured
   * and none named, the read is refused as `ambiguous` rather than guessed. An
   * explicit id always wins, and an id that no longer exists is an ERROR, never a
   * fallback to a remaining connection (which would be FR-024's "silently reading
   * the wrong AWS account", the worst outcome available here).
   *
   * This lives on the context rather than in `params` deliberately: `params` are
   * passed verbatim to the provider SDK and are influenceable by widget code, so
   * a scoping decision must not travel in them.
   */
  connectionId?: string;
  /**
   * Feature 079: WHICH member account of a management-account connection the
   * read means. Only meaningful when the resolved connection declares
   * `memberAccounts`; absent means the connection's own account. An accountId
   * that is not in the connection's declared member list is an ERROR
   * (`unknown-account`), never a fallback — the same refuse-to-guess posture as
   * `connectionId` above, and it rides the context for the same reason.
   */
  accountId?: string;
}
