// abi.ts — the module ABI + host-import allowlist, and the TRUSTED catalog.
// (Feature 003, T004. Generalized from the reference engine's catalog.js.)
//
// The untrusted agent module speaks only in integers; the trusted host owns the
// integer<->string vocabulary here. A module can *forge* a descriptor, but it
// can only name ids the catalog defines, and the credential wall re-checks every
// mapped (source, operation, resource, tenant) against the signed manifest scope.

/** The ONLY host imports a module may declare. Anything else is rejected at build. */
export const IMPORT_ALLOWLIST: ReadonlySet<string> = new Set(['env.host_log']);

/** Exports every widget module MUST provide (validated at build). */
export const REQUIRED_EXPORTS = [
  'memory',
  'build_query',
  'data_ptr',
  'transform',
] as const;

/** Hard cap on a module's declared linear memory (pages of 64 KiB). 16 pages = 1 MiB. */
export const MAX_MEMORY_PAGES = 16;

/** The scoped descriptor a module writes at memory offset 0: [source, operation, resource, tenant]. */
export const DESCRIPTOR_SLOTS = 4;

// ---- the trusted vocabulary (host-owned; the module only writes indices) ----

export const SOURCES = ['cloudwatch', 'datadog'] as const;
export const OPERATIONS = ['getMetricData', 'filterLogEvents', 'queryMetrics'] as const;
export const RESOURCES = [
  'cloudfront/5xxErrorRate',
  'origin/p99',
  'eu-west-1/logs',
  'billing/EstimatedCharges',
] as const;

/** Resolve a descriptor index to its catalog string, or `undefined` if out of range. */
export function resolveSource(id: number): string | undefined {
  return SOURCES[id];
}
export function resolveOperation(id: number): string | undefined {
  return OPERATIONS[id];
}
export function resolveResource(id: number): string | undefined {
  return RESOURCES[id];
}
