// tokenize.ts — mark what a finding's text is made of (spec
// 20260929-230000-finding-text-timeline, FR-002, FR-003).
//
// ONE ORDERED PASS. Each detector runs in priority order over the whole text;
// a character claimed by an earlier detector can never be part of a later
// match, so a time inside a URL stays part of the URL and an address inside a
// key=value field stays part of the field. Anything no detector claims stays
// plain text: under-detecting is the safe failure, a wrong chip is not.
//
// Pure and deterministic: it runs on the original text every render and is
// never stored. Tokens keep their exact characters, so joining the tokens of a
// text gives the text back (tested on the regression set).

export type TokenKind =
  | 'text'
  | 'url'
  | 'arn'
  | 'uuid'
  | 'time'
  | 'range'
  | 'ip'
  | 'status'
  | 'endpoint'
  | 'path'
  | 'percent'
  | 'duration'
  | 'version'
  | 'ratio'
  | 'code'
  | 'kv'
  | 'region'
  | 'const'
  | 'id'
  | 'name'
  | 'count';

export interface Token {
  kind: TokenKind;
  text: string;
}

interface Detector {
  kind: Exclude<TokenKind, 'text'>;
  re: RegExp;
  /** Capture group holding the token when the match needs leading context. */
  group?: number;
  guard?: (match: string) => boolean;
}

const REGION = '(?:us|eu|ap|sa|ca|me|af|il)-(?:north|south|east|west|central|southeast|northeast|southwest|northwest)-\\d';
const STATUS_NAMES =
  'Bad Gateway|Service Unavailable|Gateway Timeout|Internal Server Error|Not Found|Forbidden|Unauthorized|Too Many Requests|Bad Request|OK|Created|Accepted|No Content|Moved Permanently|Found';
const TIME = '\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?Z?';
const RANGE_SEP = '\\s*(?:–|—|-|to)\\s*';

function validClock(m: string): boolean {
  const p = /(\d{1,2}):(\d{2})/.exec(m);
  return !!p && Number(p[1]) < 24 && Number(p[2]) < 60;
}

/** Priority order matters: earlier detectors win overlapping text. */
export const DETECTORS: readonly Detector[] = [
  { kind: 'url', re: /\b(?:https?|s3|gs):\/\/[^\s<>"')\]]+/g },
  { kind: 'arn', re: /\barn:aws[\w-]*:[\w-]*:[\w-]*:\d*:[\w/.:*-]+/g },
  { kind: 'uuid', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { kind: 'time', re: /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g },
  { kind: 'range', re: new RegExp('\\b' + TIME + RANGE_SEP + TIME + '(?:\\s?UTC)?', 'g'), guard: (m) => (m.match(/\d{1,2}:\d{2}/g) ?? []).every(validClock) },
  { kind: 'time', re: new RegExp('\\b' + TIME + '(?:\\s?UTC)?(?![\\d:])', 'g'), guard: validClock },
  // An address stands alone: not preceded by "digit." nor followed by ".digit"
  // (so a build number 1.2.3.4.5 is not one).
  { kind: 'ip', re: /(^|[^\d.])((?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{2,5})?)\b(?!\.\d)/g, group: 2 },
  { kind: 'status', re: new RegExp('\\b[1-5]\\d\\d\\s(?:' + STATUS_NAMES + ')\\b', 'g') },
  // "502s", "5xx", "502 errors": a status code, never a duration in seconds.
  { kind: 'status', re: /\b[1-5]xx\b|\b[1-5]\d\ds\b|\b[1-5]\d\d(?=\s(?:errors?|responses?|codes?)\b)/g },
  { kind: 'kv', re: /\b[A-Za-z_][\w.-]*="[^"\n]*"/g },
  { kind: 'endpoint', re: /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD)\s\/[\w\-./{}:%]+/g },
  { kind: 'path', re: /(^|[\s(])(\/[A-Za-z0-9_][\w\-.]*(?:\/[\w\-.{}:%]+)+)/g, group: 2 },
  { kind: 'percent', re: /\b\d+(?:\.\d+)?(?:\s?(?:–|—|-)\s?\d+(?:\.\d+)?|\sto\s\d+(?:\.\d+)?)?%/g },
  { kind: 'duration', re: /\b\d+(?:\.\d+)?(?:\s?(?:–|—)\s?\d+(?:\.\d+)?)?\s?(?:ms|µs|s|sec|min|h)\b(?!-)/g },
  { kind: 'version', re: /\bv\d+(?:\.\d+){1,3}\b/g },
  { kind: 'ratio', re: /\b\d+\/\d+\b/g },
  { kind: 'code', re: /\b(?:ENOSPC|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOENT|EACCES|EADDRINUSE|EPIPE|OOMKilled|CrashLoopBackOff|ImagePullBackOff|SIGKILL|SIGSEGV)\b/g },
  { kind: 'kv', re: /\b[A-Za-z_][\w.-]*=[^\s,;)”"]*[^\s,;)”".]/g },
  { kind: 'region', re: new RegExp('\\b' + REGION + '\\b', 'g') },
  { kind: 'const', re: /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g },
  { kind: 'id', re: /\b[a-z][a-z0-9]*(?:-[a-z0-9]+){2,}\b/g, guard: (m) => /\d/.test(m) },
  { kind: 'id', re: /\b[A-Z]{2,}\d+(?:-[A-Z0-9]+)*\b|\b[A-Z]\d{2,}[A-Z0-9]*\b/g },
  { kind: 'name', re: /\b\d?[a-z]{0,3}(?:[A-Z][a-z0-9]+){3,}\b|\b\d[a-z]{2,3}[A-Z][a-z]+(?:[A-Z][a-z]+)+\b/g },
  { kind: 'count', re: /\b\d+(?:\.\d+)?(?:–\d+(?:\.\d+)?)?(?=\s(?:errors?|requests?|hosts?|instances?|pods?|retries|restarts?|regions?|edges?)\b)/g },
];

/** A text longer than this is marked only in its first part; the rest stays
 * plain. Guards against pathological input; real statements are under 4,000. */
export const TOKENIZE_MAX = 8_000;

export function tokenize(text: string): Token[] {
  const src = text ?? '';
  const scan = src.length > TOKENIZE_MAX ? src.slice(0, TOKENIZE_MAX) : src;
  const claimed = new Uint8Array(scan.length);
  const hits: Array<{ start: number; end: number; kind: Exclude<TokenKind, 'text'> }> = [];
  for (const d of DETECTORS) {
    const re = new RegExp(d.re.source, d.re.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(scan))) {
      if (m[0] === '') {
        re.lastIndex += 1;
        continue;
      }
      const piece = d.group ? m[d.group] : m[0];
      if (!piece) continue;
      const start = m.index + (d.group ? m[0].indexOf(piece) : 0);
      const trimmed = piece.replace(/[.,;:]+$/, '');
      const end = start + trimmed.length;
      if (end <= start) continue;
      let free = true;
      for (let i = start; i < end; i += 1) {
        if (claimed[i]) {
          free = false;
          break;
        }
      }
      if (!free) continue;
      if (d.guard && !d.guard(trimmed)) continue;
      claimed.fill(1, start, end);
      hits.push({ start, end, kind: d.kind });
    }
  }
  hits.sort((a, b) => a.start - b.start);
  const out: Token[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.start > pos) out.push({ kind: 'text', text: src.slice(pos, h.start) });
    out.push({ kind: h.kind, text: src.slice(h.start, h.end) });
    pos = h.end;
  }
  if (pos < src.length) out.push({ kind: 'text', text: src.slice(pos) });
  return out;
}

/** Seconds since midnight of a clock time inside a token, or null. */
export function clockSeconds(text: string): number | null {
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}

/** The two clock times of a range token, in seconds. */
export function rangeSeconds(text: string): [number, number] | null {
  const m = text.match(/\d{1,2}:\d{2}(?::\d{2})?/g);
  if (!m || m.length !== 2) return null;
  const a = clockSeconds(m[0]);
  const b = clockSeconds(m[1]);
  return a == null || b == null ? null : [a, b];
}
