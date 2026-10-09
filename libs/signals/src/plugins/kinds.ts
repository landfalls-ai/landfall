// kinds.ts, 20260906-204144-data-source-sdk (research R1, data-model §1): the canonical
// capability objects a source MAY implement on top of its raw `operations()`/`invoke()`.
//
// `MetricsSource` and `LogsSource` extend `SourcePlugin` with one capability object each
// (`metrics`, `logs`). A capability carries the kind's canonical calls (`list`/`range` for
// metrics, `streams`/`range` for logs), the kind's own `WindowSpec`, and an optional shape
// adapter (`toSeries`/`toEntries`, research R2). Canonical calls ALWAYS delegate to
// `invoke()`, so audit, scope and provenance are identical whichever door a caller used.
// The raw-invoke path is untouched: an agent's free-form `query_metric` still names the
// provider's own operation, and a plugin that implements no capability is still a plugin.

import type { RawResult, TenantContext } from '../model/raw';
import type { LogEntry, RawSeries, WindowBounds } from '../model/shapes';
import type { WindowSpec } from '../model/window';
import type { SourcePlugin } from './plugin';

/** Canonical metrics calls. */
export interface MetricsCapability {
  /** Which metric names exist (the DISCOVER step). */
  list(filter: { namespace?: string; match?: string }, ctx: TenantContext): Promise<RawResult>;
  /**
   * A series over a window. `expr` for query-language sources (PromQL, a Datadog query);
   * `selector` for sources that address a metric by provider-shaped fields (CloudWatch:
   * Namespace, MetricName, Dimensions). A source documents which it takes on its
   * `canonical: 'range'` descriptor.
   */
  range(
    q: { expr?: string; selector?: Record<string, unknown>; window: WindowBounds; step?: number },
    ctx: TenantContext,
  ): Promise<RawResult>;
  /** A single evaluation instant, when the source has one. */
  instant?(
    q: { expr?: string; selector?: Record<string, unknown>; atMs?: number },
    ctx: TenantContext,
  ): Promise<RawResult>;
  /** How the range operation names its time params. */
  readonly window: WindowSpec;
  /** Optional shape adapter; `undefined`, empty or a throw means "use the raw path". */
  toSeries?(raw: unknown): RawSeries[] | undefined;
}

/** Canonical logs calls. */
export interface LogsCapability {
  /** Which streams / groups / labels exist (the DISCOVER step). */
  streams(filter: { prefix?: string; label?: string }, ctx: TenantContext): Promise<RawResult>;
  /** Log lines matching `query` over a window. */
  range(q: { query: string; window: WindowBounds; limit?: number }, ctx: TenantContext): Promise<RawResult>;
  /** How the range operation names its time params. */
  readonly window: WindowSpec;
  /** Optional shape adapter; `undefined`, empty or a throw means "use the raw path". */
  toEntries?(raw: unknown): LogEntry[] | undefined;
}

export interface MetricsSource extends SourcePlugin {
  readonly metrics: MetricsCapability;
}

export interface LogsSource extends SourcePlugin {
  readonly logs: LogsCapability;
}

function isCapability(value: unknown, required: string[]): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return required.every((name) => typeof record[name] === 'function') && typeof record['window'] === 'object';
}

/** True when the plugin implements the canonical metrics capability. */
export function isMetricsSource(p: SourcePlugin): p is MetricsSource {
  return isCapability((p as Partial<MetricsSource>).metrics, ['list', 'range']);
}

/** True when the plugin implements the canonical logs capability. */
export function isLogsSource(p: SourcePlugin): p is LogsSource {
  return isCapability((p as Partial<LogsSource>).logs, ['streams', 'range']);
}
