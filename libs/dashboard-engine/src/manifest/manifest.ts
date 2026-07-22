// manifest.ts — the signed security contract. (Feature 003, T005.)
// Generalized from the reference engine's manifest: scope is expressed over
// feature-002 plugin (source, operation, resource) tuples + tenant, not a
// hardcoded CloudWatch catalog. See contracts/manifest.schema.json.

/** The declared authority a module is signed for. The wall denies anything outside it. */
export interface Scope {
  /** MUST equal the verified session tenant at query time (cross-tenant → deny). */
  tenantId: string;
  /** Allowed feature-002 plugin sources. */
  sources: string[];
  /** Allowed read operations. */
  operations: string[];
  /** Allowed resource selectors (namespaces / log groups / metric names / entity ids). */
  resources: string[];
}

/** The manifest as signed (everything except the signature). */
export interface ManifestBody {
  moduleId: string;
  /** `sha256:<hex>` of the compiled artifact; the host verifies this before running. */
  hash: string;
  scope: Scope;
  /** The export ABI actually present in the artifact (validated at build). */
  exports: string[];
  signedBy: string;
  createdAt: string;
}

/** A signed manifest = body + detached signature. */
export interface ModuleManifest extends ManifestBody {
  sig: string;
}

/** Deterministic, recursively-sorted JSON so signing/verification is stable. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}
