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
 * Feature 20260817-095429 (FR-002): the base reading stylesheet for a rendered
 * Markdown document. Inline, no external resource (the frame is sandbox=""
 * and would not be allowed to fetch one anyway). System fonts only.
 */
export const MARKDOWN_BASE_CSS = `
:root{color-scheme:light}
body{margin:0;padding:18px 22px;max-width:76ch;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#1c2330;background:#fff}
h1,h2,h3,h4{line-height:1.25;margin:1.2em 0 .5em}h1{font-size:22px}h2{font-size:18px}h3{font-size:15px}
p,ul,ol,pre,table,blockquote{margin:0 0 .9em}
code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px}
code{background:#f1f3f6;padding:1px 4px;border-radius:3px}
pre{background:#f1f3f6;padding:10px 12px;border-radius:6px;overflow:auto}pre code{background:none;padding:0}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #dde2ea;vertical-align:top}th{font-weight:600}
blockquote{margin-left:0;padding-left:12px;border-left:3px solid #cbd3de;color:#4b5565}
a{color:#0e6f6a}img{max-width:100%}hr{border:0;border-top:1px solid #dde2ea;margin:1.2em 0}
`;

/**
 * Wraps rendered Markdown in a full document that DECLARES ITS ENCODING and
 * carries the base stylesheet. Without `<meta charset>` (and without a
 * charset on the Blob type) the sandboxed frame decoded the bytes as
 * windows-1252 and rendered "â€"" for an em dash — seen live on Landfall 51.
 * The wrapper adds no script and no external reference, so the frame keeps
 * the same `sandbox=""` proof HTML artifacts already have.
 */
export function wrapMarkdownDocument(bodyHtml: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${MARKDOWN_BASE_CSS}</style></head><body>${bodyHtml}</body></html>`;
}

/**
 * Markdown source → a blob URL of its rendered HTML, ready to hand to the
 * same `<iframe sandbox="" src={url} />` JSX the `'sandboxed-iframe'` render
 * mode already uses. Caller owns the URL's lifetime (matches the existing
 * `URL.revokeObjectURL` discipline in `ArtifactViewer.tsx`/`ArtifactCard.tsx`).
 */
export function markdownToBlobUrl(source: string): string {
  const html = wrapMarkdownDocument(markdownToHtml(source));
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  return URL.createObjectURL(blob);
}
