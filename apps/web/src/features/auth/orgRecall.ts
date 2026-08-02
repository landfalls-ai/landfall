// orgRecall.ts — feature 045, US2 / FR-011–FR-014.
//
// The organizations this BROWSER has been used to sign in to. A convenience,
// and only a convenience.
//
// ── What is stored, and what is deliberately not ──────────────────────────
// `{ slug, displayName, lastUsedAt }`. That is the whole record, and the type
// below is the enforcement: there is no field to put anything else in.
//
//   • NO EMAIL, EVER. A shared or stolen device may reveal *which
//     organizations were used here*; it must never reveal *who used them*.
//     That distinction is the entire point of the exclusion, and it costs only
//     the convenience of a pre-filled email field.
//   • No user id, no organization id, no token, no credential — consistent with
//     024/031, which forbid exposing raw identifiers to users at all.
//   • `displayName` comes only from a previous AUTHENTICATED session (`GET /me`
//     → `sessionOrganization.name`). The anonymous branch lookup returns no
//     name at all, by design (FR-008), so there is no path by which an
//     unauthenticated response can populate this.
//
// ── What it is NOT ────────────────────────────────────────────────────────
// Not a credential. Not a membership claim. Never an input to the branch
// decision: selecting a recalled organization performs the SAME fresh
// server-side lookup as typing the slug (FR-005/FR-014), so an organization
// that has since enabled SSO can never get a password form out of a stale
// entry. And per FR-023 it is never consulted to place an AUTHENTICATED
// person — the session decides that, always.
//
// ── Why it lives in its own module with no imports ────────────────────────
// The repo's web unit tests run under a node jest environment with a minimal
// localStorage polyfill and deliberately avoid importing the API client (which
// uses `import.meta`). Keeping this module dependency-free is what makes
// SC-008 and SC-012 directly assertable.

/** The complete stored record. Three fields; there is no fourth. */
export interface RecalledOrg {
  /** Already semi-public: it appears in URLs, invitations and connector resource URLs. */
  slug: string;
  /** From a prior authenticated session. Never from the anonymous lookup. */
  displayName: string;
  /** ISO-8601. Drives both ordering and expiry. */
  lastUsedAt: string;
}

const STORAGE_KEY = 'landfall.recentOrgs';

/** FR-012: the newest five, and no more. */
export const MAX_RECALLED_ORGS = 5;

/** FR-012: anything older than this is dropped ON READ. */
export const RECALL_TTL_DAYS = 90;

const RECALL_TTL_MS = RECALL_TTL_DAYS * 24 * 60 * 60 * 1000;

function storage(): Storage | undefined {
  try {
    return window.localStorage as unknown as Storage;
  } catch {
    return undefined;
  }
}

/**
 * A stored value is untrusted input: it can be edited by hand, corrupted by a
 * half-written quota failure, or left behind by an older version of this
 * module. Anything that is not exactly the expected shape is discarded rather
 * than partially honoured.
 */
function parse(raw: string | null): RecalledOrg[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(isRecalledOrg);
  } catch {
    return [];
  }
}

function isRecalledOrg(value: unknown): value is RecalledOrg {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['slug'] === 'string' &&
    v['slug'].length > 0 &&
    typeof v['displayName'] === 'string' &&
    typeof v['lastUsedAt'] === 'string' &&
    !Number.isNaN(Date.parse(v['lastUsedAt']))
  );
}

function write(entries: RecalledOrg[]): void {
  const store = storage();
  if (!store) return;
  try {
    if (entries.length === 0) {
      // Removing the last entry removes the KEY, not just its contents —
      // FR-013's "removal MUST leave nothing behind" is about what is left on
      // the device, and an empty array is still a trace.
      store.removeItem(STORAGE_KEY);
      return;
    }
    store.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* private mode / quota — recall is a convenience and must never throw */
  }
}

/**
 * The organizations to offer, newest first.
 *
 * Expiry is applied HERE, on read, and the pruned list is written back — so a
 * device that is never signed into again still forgets, rather than keeping a
 * list alive until the next write happens to prune it.
 */
export function listRecalledOrgs(now: number = Date.now()): RecalledOrg[] {
  const store = storage();
  const all = parse(store?.getItem(STORAGE_KEY) ?? null);
  const fresh = all
    .filter((entry) => now - Date.parse(entry.lastUsedAt) < RECALL_TTL_MS)
    .sort((a, b) => Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt))
    .slice(0, MAX_RECALLED_ORGS);

  if (fresh.length !== all.length) write(fresh);
  return fresh;
}

/**
 * Record a successful, AUTHENTICATED entry into an organization.
 *
 * The signature is the enforcement of FR-012: two strings, neither of which can
 * be an email or an id without the caller going out of its way. Call this only
 * after `GET /me` has named the organization — never from the anonymous lookup,
 * which has no name to give.
 */
export function rememberOrg(slug: string, displayName: string, now: number = Date.now()): void {
  if (!slug) return;
  const existing = listRecalledOrgs(now).filter((entry) => entry.slug !== slug);
  write(
    [{ slug, displayName, lastUsedAt: new Date(now).toISOString() }, ...existing].slice(
      0,
      MAX_RECALLED_ORGS,
    ),
  );
}

/** FR-013: forget one organization, leaving nothing behind. */
export function forgetOrg(slug: string, now: number = Date.now()): void {
  write(listRecalledOrgs(now).filter((entry) => entry.slug !== slug));
}

/** Forget everything. Used by the "clear this list" affordance. */
export function clearRecalledOrgs(): void {
  write([]);
}
