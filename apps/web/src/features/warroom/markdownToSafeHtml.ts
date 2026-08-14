// markdownToSafeHtml.ts — feature 115 (US1, research.md R2).
//
// Converts Markdown source text to an HTML string via `marked` (the one new
// dependency this feature adds — a small, widely-used, single-purpose
// Markdown parser; see research.md R2 for the buy-vs-build reasoning). The
// output is a plain string, nothing more: it is NEVER injected into the
// React tree via `dangerouslySetInnerHTML`. Instead, callers hand this
// string to a blob URL and render it through the SAME locked-down
// `sandbox=""` iframe `ArtifactCard`/`ArtifactViewer` already use for HTML
// artifacts — Markdown rendering inherits that EXISTING security proof
// rather than needing a new one.
import { marked } from 'marked';

/** Pure: Markdown source → an HTML string. No I/O, no DOM access. */
export function markdownToHtml(source: string): string {
  // `marked.parse` is synchronous unless a custom async extension is
  // registered (none is, here) — cast narrows the return type accordingly.
  return marked.parse(source, { async: false }) as string;
}

/**
 * Markdown source → a blob URL of its rendered HTML, ready to hand to the
 * same `<iframe sandbox="" src={url} />` JSX the `'sandboxed-iframe'` render
 * mode already uses. Caller owns the URL's lifetime (matches the existing
 * `URL.revokeObjectURL` discipline in `ArtifactViewer.tsx`/`ArtifactCard.tsx`).
 */
export function markdownToBlobUrl(source: string): string {
  const html = markdownToHtml(source);
  const blob = new Blob([html], { type: 'text/html' });
  return URL.createObjectURL(blob);
}
