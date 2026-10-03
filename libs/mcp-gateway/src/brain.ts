// brain.ts: argument validation for the second brain's four reads
// (specs/20261002-second-brain-vault, contracts/vault.md section 4).
//
// Pure, like `closed-list.ts`: the dispatcher validates here, BEFORE the
// reader is touched, so a malformed call reads nothing and the reader never
// re-validates. Every refusal is fixed text, never an echo of what was sent.

export const BRAIN_SEARCH_DEFAULT_LIMIT = 8;
export const BRAIN_SEARCH_MAX_LIMIT = 20;
export const BRAIN_CHANGES_DEFAULT_LIMIT = 20;
export const BRAIN_CHANGES_MAX_LIMIT = 50;
/** A file name is at most 120 characters and the deepest folder is two levels. */
export const BRAIN_PATH_MAX_CHARS = 400;

/**
 * The vault's folders, in reading order. Structurally copied from
 * `@landfall/brain-vault` (this lib imports nothing from it); core-api's
 * reader spec checks the two lists against each other.
 */
export const BRAIN_FOLDERS = ['lessons', 'resources', 'incidents', 'improvements', 'notes', 'views', 'maps', 'skills'] as const;
export type BrainFolder = (typeof BRAIN_FOLDERS)[number];

// A RESULT HAS TO FIT THE CLIENT. A brain of a hundred lessons listed whole
// was 111 KB, about 28,000 tokens, and a common client refuses a tool result
// over 25,000. So nothing here returns "everything": the index is an overview
// (the top-level pages, and per folder a count and its first pages), a folder
// is listed a part at a time, and a page is read a part at a time.

/** How many pages of each folder the overview shows. */
export const BRAIN_INDEX_PREVIEW = 8;
export const BRAIN_INDEX_DEFAULT_LIMIT = 50;
export const BRAIN_INDEX_MAX_LIMIT = 100;
export const BRAIN_OFFSET_MAX = 10_000_000;
/** The most bytes of page rows one listing returns, whatever the limit asked for. */
export const BRAIN_LISTING_MAX_BYTES = 36_000;
/** A title longer than this is cut in a listing row. The page itself has it whole. */
export const BRAIN_ROW_TITLE_CHARS = 160;
/** How much of a page one `brain_read` returns unless asked otherwise. */
export const BRAIN_READ_DEFAULT_CHARS = 40_000;
export const BRAIN_READ_MIN_CHARS = 1_000;
export const BRAIN_READ_MAX_CHARS = 80_000;
/** The most outgoing links, and the most backlinks, one `brain_read` lists. The totals are given beside them. */
export const BRAIN_LINKS_MAX = 30;

export const INVALID_BRAIN_QUERY_MESSAGE = 'invalid arguments: query must be between 2 and 200 characters';
export const INVALID_BRAIN_SEARCH_LIMIT_MESSAGE = 'invalid arguments: limit must be an integer between 1 and 20';
export const INVALID_BRAIN_CHANGES_LIMIT_MESSAGE = 'invalid arguments: limit must be an integer between 1 and 50';
export const INVALID_BRAIN_PATH_MESSAGE = 'invalid arguments: path must be a page path from brain_index or brain_search';
export const INVALID_BRAIN_FOLDER_MESSAGE = `invalid arguments: folder must be one of ${BRAIN_FOLDERS.join(', ')}`;
export const INVALID_BRAIN_INDEX_LIMIT_MESSAGE = 'invalid arguments: limit must be an integer between 1 and 100';
export const INVALID_BRAIN_OFFSET_MESSAGE = 'invalid arguments: offset must be a whole number, zero or more';
export const BRAIN_PAGING_NEEDS_FOLDER_MESSAGE = 'invalid arguments: limit and offset list one folder, so pass folder with them';
export const INVALID_BRAIN_MAX_CHARS_MESSAGE = 'invalid arguments: maxChars must be an integer between 1000 and 80000';

function record(args: unknown): Record<string, unknown> {
  return args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/** An optional integer: absent means the default, anything else must be in range. */
function parseInteger(raw: unknown, fallback: number, min: number, max: number): number | null {
  if (raw === undefined || raw === null) return fallback;
  // Some clients send every argument as text; a string of digits is a number.
  const n = typeof raw === 'string' && /^\d{1,9}$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function parseLimit(raw: unknown, fallback: number, max: number): number | null {
  return parseInteger(raw, fallback, 1, max);
}

/** What `brain_index` was asked for: the overview (`folder: null`) or one part of one folder. */
export interface BrainIndexRequest {
  folder: BrainFolder | null;
  limit: number;
  offset: number;
}

export function parseBrainIndexArgs(args: unknown): ({ ok: true } & BrainIndexRequest) | { ok: false; error: string } {
  const a = record(args);
  const raw = a['folder'];
  let folder: BrainFolder | null = null;
  if (raw !== undefined && raw !== null && raw !== '') {
    const name = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/\/+$/, '') : '';
    if (!(BRAIN_FOLDERS as readonly string[]).includes(name)) return { ok: false, error: INVALID_BRAIN_FOLDER_MESSAGE };
    folder = name as BrainFolder;
  }
  const limit = parseLimit(a['limit'], BRAIN_INDEX_DEFAULT_LIMIT, BRAIN_INDEX_MAX_LIMIT);
  if (limit === null) return { ok: false, error: INVALID_BRAIN_INDEX_LIMIT_MESSAGE };
  const offset = parseInteger(a['offset'], 0, 0, BRAIN_OFFSET_MAX);
  if (offset === null) return { ok: false, error: INVALID_BRAIN_OFFSET_MESSAGE };
  // The overview is one fixed answer. A limit or an offset without a folder
  // would be answered with that same overview again, which reads as "no more".
  const paging = (a['limit'] !== undefined && a['limit'] !== null) || offset > 0;
  if (!folder && paging) return { ok: false, error: BRAIN_PAGING_NEEDS_FOLDER_MESSAGE };
  return { ok: true, folder, limit, offset };
}

export function parseBrainSearchArgs(args: unknown): { ok: true; query: string; limit: number } | { ok: false; error: string } {
  const a = record(args);
  const query = typeof a['query'] === 'string' ? a['query'].replace(/\s+/g, ' ').trim() : '';
  if (query.length < 2 || query.length > 200) return { ok: false, error: INVALID_BRAIN_QUERY_MESSAGE };
  const limit = parseLimit(a['limit'], BRAIN_SEARCH_DEFAULT_LIMIT, BRAIN_SEARCH_MAX_LIMIT);
  if (limit === null) return { ok: false, error: INVALID_BRAIN_SEARCH_LIMIT_MESSAGE };
  return { ok: true, query, limit };
}

export function parseBrainChangesArgs(args: unknown): { ok: true; limit: number } | { ok: false; error: string } {
  const limit = parseLimit(record(args)['limit'], BRAIN_CHANGES_DEFAULT_LIMIT, BRAIN_CHANGES_MAX_LIMIT);
  return limit === null ? { ok: false, error: INVALID_BRAIN_CHANGES_LIMIT_MESSAGE } : { ok: true, limit };
}

/**
 * A page path. The vault is not a file system and a path is only ever a name
 * looked up in a rendered list, but a traversal-shaped path is refused here
 * rather than looked up: nothing a client sends should even resemble a way out.
 */
export function parseBrainPathArg(args: unknown): { ok: true; path: string } | { ok: false; error: string } {
  const raw = record(args)['path'];
  const path = typeof raw === 'string' ? raw.trim() : '';
  const bad =
    path.length === 0 ||
    path.length > BRAIN_PATH_MAX_CHARS ||
    path.startsWith('/') ||
    path.includes('\\') ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f]/.test(path) ||
    path.split('/').some((segment) => segment === '..');
  return bad ? { ok: false, error: INVALID_BRAIN_PATH_MESSAGE } : { ok: true, path };
}

/** Which part of a page `brain_read` was asked for. */
export interface BrainReadWindow {
  offset: number;
  maxChars: number;
}

/**
 * `brain_read`'s arguments: the path (which may end in a link's fragment,
 * `#^ev-5`; the reader takes it off), and the part of the page wanted.
 */
export function parseBrainReadArgs(args: unknown): ({ ok: true; path: string } & BrainReadWindow) | { ok: false; error: string } {
  const path = parseBrainPathArg(args);
  if (!path.ok) return path;
  const a = record(args);
  const offset = parseInteger(a['offset'], 0, 0, BRAIN_OFFSET_MAX);
  if (offset === null) return { ok: false, error: INVALID_BRAIN_OFFSET_MESSAGE };
  const maxChars = parseInteger(a['maxChars'], BRAIN_READ_DEFAULT_CHARS, BRAIN_READ_MIN_CHARS, BRAIN_READ_MAX_CHARS);
  if (maxChars === null) return { ok: false, error: INVALID_BRAIN_MAX_CHARS_MESSAGE };
  return { ok: true, path: path.path, offset, maxChars };
}
