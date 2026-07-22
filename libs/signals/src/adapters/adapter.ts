// Source-adapter contract + registry (feature 002, T009).
//
// Each telemetry source (CloudWatch/AWS, Datadog) implements the same read-only
// interface, mapping its source into the normalized signal model. Adapters are
// registered by source; the credential-proxy selects/merges per query. Adding an
// adapter is additive — no interface change. No concrete adapters exist yet
// (that is US2); this defines the seam.

import type {
  ChangeQuery,
  LogQuery,
  MetricQuery,
} from '../model/query';
import type {
  ChangeResult,
  LogResult,
  MetricResult,
  SignalSource,
} from '../model/result';

/**
 * The read-only contract every source adapter implements. Methods map a
 * normalized query onto the source's read APIs and return normalized results.
 * There are deliberately no write/mutation methods (FR-007/FR-022).
 */
export interface SignalAdapter {
  /** The source this adapter serves (its provenance tag). */
  readonly source: SignalSource;
  getMetric(query: MetricQuery): Promise<MetricResult>;
  getLogs(query: LogQuery): Promise<LogResult>;
  getChanges(query: ChangeQuery): Promise<ChangeResult>;
}

/**
 * A minimal in-memory registry of adapters keyed by {@link SignalSource}. The
 * proxy consults it to resolve the adapter(s) for a query. Concrete adapters are
 * registered in US2.
 */
export class AdapterRegistry {
  private readonly adapters = new Map<SignalSource, SignalAdapter>();

  /** Register (or replace) the adapter serving a source. */
  register(adapter: SignalAdapter): void {
    this.adapters.set(adapter.source, adapter);
  }

  /** Resolve the adapter for a source, or `undefined` if none is registered. */
  get(source: SignalSource): SignalAdapter | undefined {
    return this.adapters.get(source);
  }

  /** All registered adapters (for fan-out/merge). */
  all(): SignalAdapter[] {
    return [...this.adapters.values()];
  }

  /** Whether any adapter is registered for a source. */
  has(source: SignalSource): boolean {
    return this.adapters.has(source);
  }
}
