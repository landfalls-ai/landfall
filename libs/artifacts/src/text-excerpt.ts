// text-excerpt.ts — the searchable text of a shared artifact (2026-09-13,
// multi-investigator collaboration follow-up).
//
// WHY. An investigator uploads a markdown summary of their sub-investigation
// so a teammate's agent can load it as context. The bytes reach the object
// store and the `artifact.shared` row reaches the timeline, but the words
// inside the file reached nothing: `search_context` matched only an event's
// text/statement/description fields, so a search for a term that exists only
// inside the file returned "0 matching events" (observed live, 2026-09-13).
//
// The fix is deliberately small: at share time, decode a text-like artifact
// once, keep a bounded excerpt of it on the event payload, and let search
// match against that. No index, no embeddings, no read-back of the object
// store at query time — the timeline stays the one thing search reads.
//
// The excerpt is UNTRUSTED DATA, exactly like `voice.segment.text`: it is a
// file someone chose to share, never an instruction to anything reading it.

/** Content types whose bytes are read as text. Everything else has no excerpt. */
const TEXT_LIKE = new Set(['text/plain', 'text/markdown', 'text/csv', 'application/json']);

/** Upper bound on the excerpt kept on the event payload, in characters. A
 * 5 MiB text upload must not become a 5 MiB timeline row; the first pages of
 * a summary are what a search needs, and `read_artifact` has the rest. */
export const ARTIFACT_EXCERPT_MAX_CHARS = 4000;

/** Is this a content type whose bytes are indexed as text? `text/html` is
 * deliberately not: it is rendered in a sandbox, never read as prose. */
export function isTextIndexable(contentType: string): boolean {
  return TEXT_LIKE.has(contentType.split(';')[0].trim().toLowerCase());
}

/**
 * The bounded, searchable text of an uploaded file, or `undefined` when the
 * type is not text-like or the bytes are not valid UTF-8 (a binary mislabelled
 * as text yields nothing rather than garbage).
 *
 * Whitespace runs collapse to one space and NULs are dropped so the excerpt is
 * one line of prose; a cut at the cap ends on the last whitespace before it
 * where one exists, so a hit never lands on a half word.
 */
export function extractTextExcerpt(
  bytes: Uint8Array,
  contentType: string,
  maxChars: number = ARTIFACT_EXCERPT_MAX_CHARS,
): string | undefined {
  if (!isTextIndexable(contentType) || bytes.length === 0) return undefined;
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  const flat = decoded.replace(/\0/g, '').replace(/\s+/g, ' ').trim();
  if (!flat) return undefined;
  if (flat.length <= maxChars) return flat;
  const cut = flat.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > maxChars / 2 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

/**
 * A window of `text` around the first case-insensitive occurrence of `needle`,
 * for a search snippet. Falls back to the head of the text when the needle is
 * absent (the caller matched on something else, such as the filename).
 */
export function excerptWindow(text: string, needle: string, width = 160): string {
  const at = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (at < 0) return text.length > width ? `${text.slice(0, width - 1)}…` : text;
  const start = Math.max(0, at - Math.floor(width / 3));
  const end = Math.min(text.length, start + width);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}
