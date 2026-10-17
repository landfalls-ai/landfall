// policy.ts — this feature's own deny-by-default upload allowlist/size cap
// (research.md R2). Starts from libs/artifacts/src/policy.ts's ALLOWED_TYPES —
// the FUNCTIONS are copied (not imported: this feature's allowlist is
// intentionally its own, smaller set — no text/html, no text/csv — since an
// architecture document is never rendered as active content the way a shared
// artifact can be), matching that module's own "server is the source of
// truth" header comment.

/** research.md R22 (S3): explicit v1 limitation — a several-hundred-page PDF
 * will exceed this and must be rejected cleanly (FR-004), not silently
 * truncated. Same value as libs/artifacts/src/policy.ts's MAX_ARTIFACT_BYTES,
 * reused verbatim, not re-derived. */
export const MAX_ARCHITECTURE_DOC_BYTES = 5 * 1024 * 1024;

/** text documents, Mermaid/PlantUML-as-text, and raster diagram images —
 * covers every input Clarifications Q1/Q2 describe (research.md R2). */
export const ALLOWED_ARCHITECTURE_DOC_TYPES: ReadonlySet<string> = new Set([
  'text/plain',
  'text/markdown',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

export type ArchitectureDomain = 'code' | 'infrastructure' | 'security' | 'business';
const VALID_DOMAINS: ReadonlySet<string> = new Set(['code', 'infrastructure', 'security']);

export type PolicyRejectCode = 'too_large' | 'unsupported_type' | 'empty' | 'missing_domain' | 'unknown_supersedes_source_id';

export type PolicyResult = { ok: true } | { ok: false; code: PolicyRejectCode; reason: string };

/** Normalize a content type: lowercase, drop any `; charset=…` parameters
 * (same shape as libs/artifacts/src/policy.ts's normalizeContentType). */
export function normalizeContentType(raw: unknown): string {
  return String(raw ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

/**
 * FR-001 through FR-004: the single server-side gate, run BEFORE any object-
 * store write. `supersedesSourceIdExists` is a caller-supplied lookup result
 * (this function stays pure/DB-free) — pass `true` when no supersedesSourceId
 * was given at all.
 */
export function checkArchitectureUploadPolicy(input: {
  contentType: unknown;
  size: number;
  domain: unknown;
  supersedesSourceIdExists: boolean;
  /** specs/20261017-business-process-impact: `business` is a valid domain only while the feature is on,
   * so an organization with it off sees exactly the three domains it always saw (FR-018). */
  allowBusinessDomain?: boolean;
}): PolicyResult {
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, code: 'empty', reason: 'document is empty (zero bytes)' };
  }
  if (size > MAX_ARCHITECTURE_DOC_BYTES) {
    const mib = (MAX_ARCHITECTURE_DOC_BYTES / (1024 * 1024)).toFixed(0);
    return { ok: false, code: 'too_large', reason: `document exceeds ${mib} MiB limit` };
  }
  const contentType = normalizeContentType(input.contentType);
  if (!ALLOWED_ARCHITECTURE_DOC_TYPES.has(contentType)) {
    return {
      ok: false,
      code: 'unsupported_type',
      reason: `content type "${contentType || '(missing)'}" is not a supported architecture document type`,
    };
  }
  const domain = String(input.domain ?? '');
  const businessAllowed = input.allowBusinessDomain === true && domain === 'business';
  if (!VALID_DOMAINS.has(domain) && !businessAllowed) {
    return {
      ok: false,
      code: 'missing_domain',
      reason: input.allowBusinessDomain === true ? 'domain must be one of code, infrastructure, security, business' : 'domain must be one of code, infrastructure, security',
    };
  }
  if (!input.supersedesSourceIdExists) {
    return { ok: false, code: 'unknown_supersedes_source_id', reason: 'supersedesSourceId does not reference an existing source in this organization' };
  }
  return { ok: true };
}
