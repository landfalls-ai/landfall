// types.ts — execution request/result + limits + structured errors.
// (Feature 003, T006.)

/** Hard per-execution ceilings enforced by the sandbox host. */
export interface Limits {
  /** Wall-clock budget for a single WASM phase; exceeding it terminates the worker. */
  wallMs: number;
  /** Max bytes the produced widget data may occupy (guards runaway output). */
  maxOutputBytes: number;
}

export const DEFAULT_LIMITS: Limits = {
  wallMs: 2_000,
  maxOutputBytes: 256 * 1024,
};

/** Everything a single sandbox run needs. `ctx` is the VERIFIED session (trusted). */
export interface ExecutionRequest {
  ctx: CallerContextRef;
  incidentId?: string;
  widgetId?: string;
  moduleId: string;
  /** The intended query the host hands the module's build_query (source/op/resource/tenant ids). */
  config: DescriptorConfig;
  limits?: Limits;
}

/** Re-exported to avoid a cycle; mirrors ports.CallerContext. */
export interface CallerContextRef {
  tenantId: string;
  actorId: string;
}

/** The integer ids the host passes to build_query (the intended, pre-forgery config). */
export interface DescriptorConfig {
  sourceId: number;
  operationId: number;
  resourceId: number;
  /** Index into the host's trusted tenant list — used only to detect forgery at the wall. */
  tenantId: number;
}

export type ErrorKind =
  | 'unauthenticated'
  | 'hash-mismatch'
  | 'scope-denied'
  | 'timeout'
  | 'runtime-throw'
  | 'output-too-large'
  | 'contract-invalid'
  | 'partial-data';

export interface StructuredError {
  kind: ErrorKind;
  message: string;
  detail?: string;
}

export interface Provenance {
  moduleId: string;
  hash: string;
  pluginCalls: Array<{ source: string; operation: string; fetchedAt: string; partial?: boolean }>;
}

export interface ExecutionResult {
  outcome: 'ok' | 'error';
  // `series` is the numeric WASM-transform output (metric shapes). Feature 013:
  // `shape` is the detected raw shape and `shaped` is the raw-derived, per-type
  // contract data for NON-numeric shapes (logs/events/lists) — so widgets render
  // from the actual raw payload, not a forced numeric series.
  data?: { series: number[]; shape?: string; shaped?: Record<string, unknown>; seriesSet?: Array<{ label: string; unit?: string; points: Array<{ t: string; v: number }> }> };
  error?: StructuredError;
  provenance: Provenance;
  resourceUsage: { wallMs: number };
}
