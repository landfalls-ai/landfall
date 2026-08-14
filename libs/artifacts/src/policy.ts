// policy.ts — the server-enforced upload policy (feature 025, US3) + the
// safe-render classification (US2). Pure + total: deny-by-default so an
// unforeseen dangerous type is refused (Constitution II). The MCP client
// pre-checks with the same policy for a fast local error, but the SERVER is the
// source of truth (FR-005).

import type { SafeRenderMode } from './types';

/** Default per-artifact size cap: 5 MiB (tunable via config; server-enforced). */
export const MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;

/**
 * Allowlisted content types (deny-by-default). SVG is intentionally EXCLUDED in
 * v1 for a smaller attack surface (it can carry script) — `classifySafeRenderMode`
 * still maps it to the sandboxed path defensively, but the policy refuses it.
 */
export const ALLOWED_TYPES: ReadonlySet<string> = new Set([
  'text/html',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
]);

/** Why an upload was rejected — maps to an HTTP status in the controller. */
export type PolicyRejectCode = 'too_large' | 'unsupported_type' | 'empty';

export type PolicyResult =
  | { ok: true }
  | { ok: false; code: PolicyRejectCode; reason: string };

/** Normalize a content type: lowercase, drop any `; charset=…` parameters. */
export function normalizeContentType(raw: unknown): string {
  return String(raw ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

/**
 * The single server-side gate (FR-005). Runs BEFORE any object-store write or
 * event append: rejects zero-byte, oversized, and non-allowlisted uploads with a
 * clear reason. On rejection the caller shares NOTHING (SC-003).
 */
export function checkUploadPolicy(
  input: {
    contentType: unknown;
    size: number;
  },
  maxBytes: number = MAX_ARTIFACT_BYTES,
): PolicyResult {
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, code: 'empty', reason: 'artifact is empty (zero bytes)' };
  }
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : MAX_ARTIFACT_BYTES;
  if (size > cap) {
    const mib = (cap / (1024 * 1024)).toFixed(0);
    return { ok: false, code: 'too_large', reason: `artifact exceeds ${mib} MiB limit` };
  }
  const contentType = normalizeContentType(input.contentType);
  if (!ALLOWED_TYPES.has(contentType)) {
    return {
      ok: false,
      code: 'unsupported_type',
      reason: `content type "${contentType || '(missing)'}" is not allowed`,
    };
  }
  return { ok: true };
}

/**
 * Classify how the web opens a given (validated) content type SAFELY. Pure
 * function of the contentType — never the bytes or filename. HTML/SVG are
 * active content → the locked-down sandboxed iframe; images/PDF → inline;
 * Markdown → rendered-with-formatting (feature 115, via that SAME sandboxed
 * path, not a new trust boundary); text/csv/json → escaped text; everything
 * else → download.
 */
export function classifySafeRenderMode(contentType: unknown): SafeRenderMode {
  const ct = normalizeContentType(contentType);
  if (ct === 'text/html' || ct === 'image/svg+xml') return 'sandboxed-iframe';
  if (ct === 'application/pdf' || ct.startsWith('image/')) return 'inline';
  if (ct === 'text/markdown') return 'markdown';
  if (ct === 'application/json' || ct.startsWith('text/')) return 'text';
  return 'download';
}
