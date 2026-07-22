// Source-plugin contract (feature 002, US2 — RAW-data plugins).
//
// Each telemetry source (CloudWatch/AWS, Datadog) implements the same read-only
// plugin interface. A plugin advertises its read operations and invokes them,
// returning the provider's RAW response wrapped in a `RawResult` envelope. There
// is NO cross-provider normalization — the plugin passes the provider payload
// through verbatim. Plugins are read-only: every operation only reads from the
// provider (FR-007/FR-022).

import type {
  OperationDescriptor,
  RawResult,
  TenantContext,
} from '../model/raw';

/**
 * The read-only contract every source plugin implements. `operations()` lets the
 * registry enumerate what the plugin can read; `invoke()` runs one operation with
 * provider-shaped params and returns the raw provider response in an envelope.
 * There are deliberately no write/mutation methods.
 */
export interface SourcePlugin {
  /** The source this plugin serves (its provenance tag), e.g. `cloudwatch`. */
  readonly source: string;
  /** The read operations this plugin supports, with brief param hints. */
  operations(): OperationDescriptor[];
  /**
   * Run a read operation. Returns the provider's raw response in a `RawResult`.
   * Throws on an unknown operation or a provider/transport failure — the
   * registry catches those into a `partial` envelope (graceful degradation).
   */
  invoke(
    operation: string,
    params: Record<string, unknown>,
    ctx: TenantContext,
  ): Promise<RawResult>;
}

/** Build the success envelope shared by every plugin (raw passthrough). */
export function rawResult(
  source: string,
  operation: string,
  params: Record<string, unknown>,
  raw: unknown,
): RawResult {
  return {
    source,
    operation,
    params,
    fetchedAt: new Date().toISOString(),
    raw,
  };
}
