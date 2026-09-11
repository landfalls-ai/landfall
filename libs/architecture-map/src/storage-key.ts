// storage-key.ts — org-scoped, content-addressed object-store key layout for
// architecture documents (research.md R1). The PATTERN is copied from
// libs/artifacts/src/storage-key.ts (content-addressed, server-derived,
// tenant-prefixed, never client input) — not the function itself, since an
// architecture document is org-scoped (tenants/{tenantId}/architecture/...),
// not incident-scoped like a shared artifact.
import { createHash } from 'node:crypto';
import { normalizeContentType } from './policy';

export function contentAddress(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function extForArchitectureContentType(contentType: unknown): string {
  const map: Record<string, string> = {
    'text/plain': '.txt',
    'text/markdown': '.md',
    'application/pdf': '.pdf',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
  };
  return map[normalizeContentType(contentType)] ?? '.bin';
}

/** `tenants/{tenantId}/architecture/{sourceId}/{sha256}{ext}` (research.md R1). */
export function architectureDocKey(tenantId: string, sourceId: string, sha256: string, ext: string): string {
  const safe = (s: string) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
  const dot = ext.startsWith('.') ? ext : `.${ext}`;
  return `tenants/${safe(tenantId)}/architecture/${safe(sourceId)}/${safe(sha256)}${dot}`;
}
