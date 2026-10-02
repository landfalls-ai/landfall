// text.ts: small pure helpers for the text the vault is made of.
//
// Two kinds of text meet in a page: sentences this library writes, and text
// that came from an incident (titles, statements, quoted findings). The second
// kind is untrusted for Markdown purposes: a quote that contains `[[` must not
// become a link, and one that ends in `^ev-9` must not become a block target.
// `mdText` is the one place that makes incident text safe to place in a page.

/** Whitespace folded to single spaces, ends trimmed. */
export function oneLine(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cut to `max` characters, three plain dots marking the cut. */
export function clip(raw: string, max: number): string {
  const chars = Array.from(raw);
  return chars.length > max ? `${chars.slice(0, Math.max(0, max - 3)).join('').trimEnd()}...` : raw;
}

/** `YYYY-MM-DD` (UTC) of an ISO instant, or '' when it is not one. */
export function day(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD HH:MM UTC`, or '' when it is not an instant. */
export function dayTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = new Date(t).toISOString();
  return `${s.slice(0, 10)} ${s.slice(11, 16)} UTC`;
}

/** A duration in words: `45s`, `12m`, `1h 5m`, `2d 3h`. */
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return 'not recorded';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Incident text made safe to stand inline in a Markdown page, on one line.
 * Escapes what would otherwise change the page's structure: wiki link
 * brackets, comment markers, raw HTML, a trailing block id, a leading block
 * marker (heading, quote, list, rule, fence), and a leading `[!`, which on
 * the first line of a blockquote would turn the quote into a callout whose
 * kind and title the quoted text chose.
 */
export function mdText(raw: string | null | undefined): string {
  let s = oneLine(raw);
  s = s
    .replace(/\[\[/g, '\\[\\[')
    .replace(/\]\]/g, '\\]\\]')
    .replace(/%%/g, '\\%\\%')
    .replace(/</g, '\\<');
  s = s.replace(/(^|\s)\^(?=[A-Za-z0-9-]+$)/, '$1\\^');
  s = s.replace(/^(\d+)([.)])(\s)/, '$1\\$2$3');
  s = s.replace(/^(#{1,6}(?=\s)|>|[-+*](?=\s)|-{3,}|={3,}|`{3,}|~{3,})/, (m) => `\\${m}`);
  s = s.replace(/^\[!/, '\\[!');
  return s;
}

/** Incident text as paragraphs, each made safe by {@link mdText}. Never empty: a blank text is one empty paragraph. */
export function mdParagraphs(raw: string | null | undefined): string[] {
  const paragraphs = String(raw ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((p) => mdText(p))
    .filter((p) => p.length > 0);
  return paragraphs.length > 0 ? paragraphs : [''];
}

/**
 * Incident text as the value of a property. Obsidian reads `[[...]]` inside a
 * text property as a link, so doubled brackets are reduced to single ones: a
 * title can never smuggle a link into a page's properties.
 */
export function propText(raw: string | null | undefined): string {
  return oneLine(raw).replace(/\[{2,}/g, '[').replace(/\]{2,}/g, ']');
}

/** Direction marks and zero-width characters: U+200B to U+200F, U+202A to U+202E, U+2066 to U+2069, U+FEFF. */
export const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/**
 * Text for a wiki link's label: one line, with the characters a label cannot
 * hold replaced. Brackets and the bar would end the label. A backtick would
 * open inline code, and the link reader blanks inline code before it looks
 * for links, so one in a label could hide the link itself. Characters nobody
 * can see are removed, so a label cannot be reordered on screen by a
 * direction mark. The page's own heading and `title` property keep the title
 * as it is.
 */
export function linkLabel(raw: string): string {
  return oneLine(raw.replace(INVISIBLE, '').replace(/[[\]|`]/g, ' '));
}

/** A subject or resource key as it is compared: case, spacing and separators folded. */
export function normalizeKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

/** A value usable as one segment of an Obsidian tag: letters, digits, `_` and `-`. */
export function tagPart(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'unknown';
}

// ── identifiers that must not leave with `ids: 'omit'` ──────────────────────

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const OPAQUE_RE = /\b(?:lf_mcp_[A-Za-z0-9_-]{20,}|[A-Fa-f0-9]{64,})\b/g;

/** What stands in for an identifier a finding happened to quote. */
export const ID_MASK = '(id)';
export const SECRET_MASK = '(redacted)';

/**
 * Replace identifier-shaped and credential-shaped runs inside free text. The
 * hosted connector refuses any result that carries one, and a quoted finding
 * can hold a request id nobody thought about. Masking keeps the page readable
 * and the connector's rule intact.
 */
export function maskIdentifiers(text: string): string {
  return text.replace(JWT_RE, SECRET_MASK).replace(UUID_RE, ID_MASK).replace(OPAQUE_RE, SECRET_MASK);
}

/** True when the text carries a UUID. */
export function hasUuid(text: string): boolean {
  UUID_RE.lastIndex = 0;
  return UUID_RE.test(text);
}

// ── a small deterministic hash, for canvas ids ──────────────────────────────

function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Sixteen lowercase hex characters derived from the text. Same text, same id. */
export function hexId(text: string): string {
  const a = fnv1a(text, 0x811c9dc5).toString(16).padStart(8, '0');
  const b = fnv1a(`${text}\u0001`, 0x9e3779b1).toString(16).padStart(8, '0');
  return `${a}${b}`;
}

/** Plain code-unit order, so a sort does not depend on the machine's locale. */
export function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
