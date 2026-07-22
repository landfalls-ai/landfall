// Normalized, source-agnostic read queries (feature 002, contracts/signals-query.md).
// These are the single normalized way callers ask for metrics / logs / changes;
// the credential-proxy resolves them to concrete source reads. Read-only.

import type { EntityRef } from './entity';

/** Inclusive time window for a query (RFC3339 timestamps). */
export interface TimeWindow {
  from: string;
  to: string;
}

/** The correlated change kinds that can be surfaced for an entity. */
export type ChangeType = 'deploy' | 'config' | 'infra';

/** A normalized metric time-series read for an entity + window. */
export interface MetricQuery {
  kind: 'metric';
  entity: EntityRef;
  window: TimeWindow;
  /** Metric name, e.g. `5xxErrorRate`. */
  name: string;
  /** Statistic/aggregation, e.g. `Average`, `Sum`, `p95`. */
  statistic?: string;
  /** Source dimensions to narrow the series (e.g. `{ DistributionId: 'E123' }`). */
  dimensions?: Record<string, string>;
}

/** A normalized log search for an entity + window. */
export interface LogQuery {
  kind: 'logs';
  entity: EntityRef;
  window: TimeWindow;
  /** Structured filter expression (source-specific dialect, best-effort). */
  filter?: string;
  /** Free-text / pattern match. */
  pattern?: string;
  /** Max entries to return. */
  limit?: number;
}

/** A normalized recent-changes read for an entity + window. */
export interface ChangeQuery {
  kind: 'changes';
  entity: EntityRef;
  window: TimeWindow;
  /** Restrict to specific change kinds; all kinds when omitted. */
  types?: ChangeType[];
}

/** Union of the normalized read queries. */
export type SignalQuery = MetricQuery | LogQuery | ChangeQuery;
