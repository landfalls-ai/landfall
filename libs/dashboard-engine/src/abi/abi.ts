// abi.ts — the module ABI + host-import allowlist.
// (Feature 003, T004. Generalized from the reference engine's catalog.js.)
//
// The untrusted agent module speaks only in integers. A module can *forge* a
// descriptor, but it can only name an index within its OWN signed manifest scope
// (feature 013: `host.ts` resolves descriptor indices against
// `manifest.scope.{sources,operations,resources}`), and the credential wall
// re-checks every mapped (source, operation, resource, tenant) against that scope.
//
// 20260906-204144-data-source-sdk (research R3): the frozen `SOURCES` /
// `OPERATIONS` / `RESOURCES` vocabulary and its `resolve*` helpers are gone. They
// had no consumer since feature 013, and a fixed provider list contradicts a
// platform whose sources are installed per organization.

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
