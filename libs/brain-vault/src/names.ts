// names.ts: file names for pages (contracts/vault.md section 1, "File names").
//
// A name comes from a title, a key, or a display id plus a title. It has to
// be valid on Windows, macOS and Linux, unique inside its folder on a file
// system that ignores case, and stable while the title does not change.
//
// The contract's rule: the characters * " \ / < > : | ? # ^ [ ] and control
// characters become a space, runs of spaces collapse, trailing dots and spaces
// are trimmed, at most 120 characters, and a collision gets " (2)", " (3)" in
// a stable order, oldest first. Four things are added here because the rule
// alone still produces names that fail somewhere: leading dots are trimmed
// (a dot file is hidden, and Obsidian does not show it), a run of percent
// signs becomes one (two of them open a comment inside a link), a name
// Windows reserves gets a leading underscore, and an empty name becomes
// "Untitled".
import { byText } from './text';

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[*"\\/<>:|?#^[\]\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
export const MAX_NAME_CHARS = 120;

function trimEnds(s: string): string {
  return s.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
}

function cut(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? trimEnds(chars.slice(0, max).join('')) : s;
}

/** One file name (no extension, no folder) from free text. Never empty. */
export function sanitizeFileName(raw: string, fallback = 'Untitled'): string {
  let s = String(raw ?? '')
    .normalize('NFC')
    .replace(FORBIDDEN, ' ')
    .replace(/%{2,}/g, '%')
    .replace(/\s+/g, ' ');
  s = cut(trimEnds(s), MAX_NAME_CHARS);
  if (!s) s = fallback;
  if (WINDOWS_RESERVED.test(s)) s = cut(`_${s}`, MAX_NAME_CHARS);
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
      name = `${cut(base, MAX_NAME_CHARS - suffix.length)}${suffix}`;
    }
    taken.add(name.toLowerCase());
    out.set(request.id, name);
  }
  return out;
}
