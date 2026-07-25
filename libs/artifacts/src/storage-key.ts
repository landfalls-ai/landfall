// storage-key.ts — content addressing + object-key layout (feature 025, D3).
// The key is derived ENTIRELY from server-side values: the tenant + incident
// (scope, from the route/session — never client input) and the sha256 content
// address of the bytes, with an extension derived from the VALIDATED content
// type (never the client filename). This bakes tenant/incident isolation into
// the key prefix and makes path traversal via a crafted filename impossible.

import { createHash } from 'node:crypto';
import { normalizeContentType } from './policy';

/** sha256 (hex) content address of the uploaded bytes — stable + dedupe-friendly. */
export function contentAddress(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Policy-derived file extension for a validated content type (leading dot). */
export function extForContentType(contentType: unknown): string {
  const map: Record<string, string> = {
    'text/html': '.html',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    'text/csv': '.csv',
    'text/markdown': '.md',
    'application/json': '.json',
  };
  return map[normalizeContentType(contentType)] ?? '.bin';
}

/**
 * The object-store key for an artifact's bytes:
 *   `tenants/{tenantId}/incidents/{incidentId}/artifacts/{sha256}{ext}`
 * `ext` derives from the validated contentType; the client filename NEVER
 * contributes to the key. Identical bytes in the same incident collapse to one
 * object (content-addressed dedupe).
 */
export function objectKey(
  tenantId: string,
  incidentId: string,
  sha256: string,
  ext: string,
): string {
  // Path components carry no dots (ids/hashes are alnum) — dropping them here
  // neutralizes any `..` traversal a crafted value could otherwise smuggle in.
  const safe = (s: string) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
  const dot = ext.startsWith('.') ? ext : `.${ext}`;
  return `tenants/${safe(tenantId)}/incidents/${safe(incidentId)}/artifacts/${safe(sha256)}${dot}`;
}
