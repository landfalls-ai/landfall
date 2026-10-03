// names.ts: file names for pages (contracts/vault.md section 1, "File names").
//
// A name comes from a title, a key, or a display id plus a title. It has to
// be valid on Windows, macOS and Linux, unique inside its folder on a file
// system that ignores case, and stable while the title does not change.
//
// The contract's rule: the characters * " \ / < > : | ? # ^ [ ] ` and control
// characters become a space, runs of spaces collapse, trailing dots and spaces
// are trimmed, at most 120 characters and 200 bytes, and a collision gets
// " (2)", " (3)" in a stable order, oldest first. Things added here because
// the rule alone still produces names that fail somewhere: leading dots are
// trimmed (a dot file is hidden, and Obsidian does not show it), a run of
// percent signs becomes one (two of them open a comment inside a link), a
// name Windows reserves gets a leading underscore, an empty name becomes
// "Untitled", characters nobody can see (direction marks, zero-width
// characters) are removed, a trailing ".md" is dropped so the extension
// is not written twice, and typographic dashes, quotation marks and the
// ellipsis are written in plain ASCII or dropped.
//
// The backtick is in the list because the link reader blanks inline code
// before it looks for links: a name that held one would hide every link to
// its page. The byte limit is there because APFS and ext4 allow 255 BYTES per
// name, not characters: 120 CJK characters are 360 bytes.
import { byText, INVISIBLE } from './text';

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[*"\\/<>:|?#^[\]`\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
/**
 * Typographic punctuation is written in plain ASCII in a NAME (the title on the
 * page keeps it). Apple's command-line `unzip` garbles any name that is not
 * ASCII, even with the archive's UTF-8 flag set, and the first production
 * export had five such names, all from an en dash or an ellipsis in an English
 * title. A name in another script still needs Finder, Explorer or a current
 * unzip; this only stops punctuation from being the reason.
 */
const DASHES = /[\u2010-\u2015\u2212]/g;
const QUOTE_MARKS = /[\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f\u2032\u2033]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
export const MAX_NAME_CHARS = 120;
/**
 * The most UTF-8 bytes a name may take. File systems limit a name to 255
 * bytes; 200 leaves room for the extension and for whatever a sync tool or
 * an archive adds.
 */
export const MAX_NAME_BYTES = 200;

function utf8Bytes(codePoint: number): number {
  return codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
}

/** Ends trimmed of dots and spaces, and a trailing `.md` dropped: the extension is added by the caller. */
function trimEnds(s: string): string {
  let out = s;
  for (;;) {
    const next = out.replace(/^[. ]+/, '').replace(/[. ]+$/, '').replace(/\.md$/i, '');
    if (next === out) return out;
    out = next;
  }
}

/** At most `maxChars` code points and `maxBytes` UTF-8 bytes, cut between code points. */
function cut(s: string, maxChars: number, maxBytes: number): string {
  let chars = 0;
  let bytes = 0;
  let end = 0;
  for (const ch of s) {
    const size = utf8Bytes(ch.codePointAt(0)!);
    if (chars + 1 > maxChars || bytes + size > maxBytes) return trimEnds(s.slice(0, end));
    chars += 1;
    bytes += size;
    end += ch.length;
  }
  return s;
}

/** One file name (no extension, no folder) from free text. Never empty. */
export function sanitizeFileName(raw: string, fallback = 'Untitled'): string {
  let s = String(raw ?? '')
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(DASHES, '-')
    .replace(QUOTE_MARKS, "'")
    .replace(/\u2026/g, '')
    .replace(FORBIDDEN, ' ')
    .replace(/%{2,}/g, '%')
    .replace(/\s+/g, ' ');
  s = cut(trimEnds(s), MAX_NAME_CHARS, MAX_NAME_BYTES);
  if (!s) s = fallback;
  if (WINDOWS_RESERVED.test(s)) s = cut(`_${s}`, MAX_NAME_CHARS, MAX_NAME_BYTES);
  return s;
}

export interface NameRequest {
  id: string;
  /** The text the name comes from. */
  text: string;
  /** Sorts oldest first; ties fall back to the id. */
  createdAt?: string | null;
}

/**
 * A unique name per id inside one folder. The oldest item keeps the plain
 * name; later ones get " (2)", " (3)". Uniqueness ignores case, because two
 * of the three file systems do.
 */
export function assignNames(requests: readonly NameRequest[], fallback = 'Untitled'): Map<string, string> {
  const ordered = [...requests].sort((a, b) => byText(a.createdAt ?? '', b.createdAt ?? '') || byText(a.id, b.id));
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const request of ordered) {
    const base = sanitizeFileName(request.text, fallback);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
      const suffix = ` (${n})`;
      name = `${cut(base, MAX_NAME_CHARS - suffix.length, MAX_NAME_BYTES - suffix.length)}${suffix}`;
    }
    taken.add(name.toLowerCase());
    out.set(request.id, name);
  }
  return out;
}
