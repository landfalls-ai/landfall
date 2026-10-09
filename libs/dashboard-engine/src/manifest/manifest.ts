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
  /**
   * Feature 046 (FR-035/FR-042a): WHICH of the organization's connections for
   * this source the widget reads — one AWS account out of several.
   *
   * This is part of the DURABLE descriptor, signed with the rest of the scope, so
   * a war room from months ago renders against the same account it always did.
   * When the agent builds a widget it INFERS this from incident context ONCE, at
   * build time (FR-042a) — never re-evaluated per render, so a widget cannot
   * change which account it reads after a human has looked at it.
   *
   * Absent means "the organization had exactly one connection, so FR-023's
   * single-connection rule answers it" — NOT "pick one". If the organization
   * later gains a second connection, a read from this widget is refused as
   * ambiguous rather than guessed.
   *
   * The TOKEN that authorizes a render is a separate artifact with a separate
   * lifetime and is never stored here (FR-035).
   */
  connectionId?: string;
  /** What the agent inferred `connectionId` FROM, so a wrong inference can be
   * diagnosed rather than merely observed (FR-042). Provenance only. */
  connectionEvidence?: string;
  /**
   * Feature 20260904-130050 (canvas widgets v3): the widget's own read — the
   * provider params the agent used, its default window and labeling hint — signed
   * with the rest of the scope. The host merges `params` under the descriptor's
   * `resource` at fetch time and the viewer's window overwrites the provider's
   * time params (never the other way round), so a module still only names what
   * it was signed for. Absent on pre-v3 modules: they resolve through the
   * canonical resource catalog exactly as before.
   */
  query?: WidgetQueryScope;
}

/** The signed read behind a query-backed widget (data-model.md, WidgetQuery). */
export interface WidgetQueryScope {
  params?: Record<string, unknown>;
  account?: string;
  window?: { lookback: string } | { from: string; to: string };
  groupBy?: string;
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
