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

export const INVALID_BRAIN_QUERY_MESSAGE = 'invalid arguments: query must be between 2 and 200 characters';
export const INVALID_BRAIN_SEARCH_LIMIT_MESSAGE = 'invalid arguments: limit must be an integer between 1 and 20';
export const INVALID_BRAIN_CHANGES_LIMIT_MESSAGE = 'invalid arguments: limit must be an integer between 1 and 50';
export const INVALID_BRAIN_PATH_MESSAGE = 'invalid arguments: path must be a page path from brain_index or brain_search';

function record(args: unknown): Record<string, unknown> {
  return args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/** An optional integer limit: absent means the default, anything else must be in range. */
function parseLimit(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined || raw === null) return fallback;
  // Some clients send every argument as text; a string of digits is a number.
  const n = typeof raw === 'string' && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : raw;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > max) return null;
  return n;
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
