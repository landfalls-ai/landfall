// sanitize.ts — the artifact filename is UNTRUSTED display text (feature 025).
// It never becomes a storage key (see storage-key.ts) and must never be treated
// as an instruction to any agent. This strips path segments (no traversal),
// removes control characters (no layout/prompt smuggling), collapses
// whitespace, and bounds the length. Rendering still escapes.

/**
 * Sanitize a client-supplied filename to a bounded, single-segment display
 * label. Returns a safe fallback when nothing usable remains.
 */
export function sanitizeFilename(raw: unknown, max = 200): string {
  const s = String(raw ?? '')
    // drop everything up to the last path separator (POSIX or Windows) — the
    // filename is a display label, never a path.
    .split(/[/\\]/)
    .pop()!
    // strip ASCII control chars (incl. newlines) so it cannot break layout or
    // smuggle formatting/instructions.
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, ' ')
    .trim();
  const bounded = s.slice(0, max).trim();
  return bounded || 'artifact';
}
