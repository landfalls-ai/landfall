// Normalized query results with provenance (feature 002, contracts/signals-query.md).
// Every result names the `source` adapter that served it and carries graceful-
// degradation info (`partial` + `missing[]`, FR-010) rather than failing wholesale.

import type { EntityRef } from './entity';
import type { ChangeType } from './query';

/** Which adapter served a result (the provenance source). */
export type SignalSource = 'datadog' | 'cloudwatch';

/** A single metric sample. */
export interface MetricPoint {
  /** RFC3339 timestamp. */
  t: string;
  value: number;
}

/** A normalized metric time-series. */
export interface MetricSeries {
  unit?: string;
  dimensions?: Record<string, string>;
  points: MetricPoint[];
}

/** A single normalized log entry. */
export interface LogEntry {
  /** RFC3339 timestamp. */
  t: string;
  message: string;
  fields?: Record<string, unknown>;
}

/** A correlated deploy/config/infra change for an entity + time. */
export interface ChangeEvent {
  type: ChangeType;
  /** RFC3339 timestamp. */
  at: string;
  entity: EntityRef;
  summary: string;
  source: string;
}

/** Fields every normalized result carries (source + degradation state). */
interface ResultBase {
  source: SignalSource;
  /** True when some requested data/sources were unavailable. */
  partial: boolean;
  /** Which sources/data were unavailable (graceful degradation, FR-010). */
  missing: string[];
}

/** Normalized metric result. */
export interface MetricResult extends ResultBase {
  kind: 'metric';
  series: MetricSeries;
}

/** Normalized log result. */
export interface LogResult extends ResultBase {
  kind: 'logs';
  entries: LogEntry[];
}

/** Normalized change result. */
export interface ChangeResult extends ResultBase {
  kind: 'changes';
  changes: ChangeEvent[];
}

/** Union of the normalized results. */
export type SignalResult = MetricResult | LogResult | ChangeResult;
