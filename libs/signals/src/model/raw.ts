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
}

/**
 * The minimal tenant/caller context every plugin invocation is scoped to and
 * audited under. Carries no credentials — the credential-proxy owns those.
 */
export interface TenantContext {
  tenantId: string;
  actorId: string;
}
