// Shared HTTP client: base URL, bearer-token storage, and a typed fetch
// helper every domain module builds on.
import { isRefreshRefusal } from './refreshRefusal';

export const API_BASE: string =
  (import.meta.env.VITE_API_BASE as string | undefined) ?? 'http://localhost:3001';

/** Feature 036 — the first-run guided demo's hosted, public LocalStack sandbox. */
export const SANDBOX_BASE: string =
  (import.meta.env.VITE_SANDBOX_BASE as string | undefined) ?? 'http://localhost:4566';

/** The public docs site (apps/docs) — a different subdomain, never same-origin with this
 * app, so every link built from this must stay an absolute URL. */
export const DOCS_BASE: string =
  (import.meta.env.VITE_DOCS_BASE as string | undefined) ?? 'http://localhost:4175';

const TOKEN_KEY = 'landfall.accessToken';
/** feature 114: the silent-refresh companion token, stored alongside the
 * access token under its own key — mirrors TOKEN_KEY's own storage shape. */
const REFRESH_KEY = 'landfall.refreshToken';

export function getAccessToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAccessToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore storage failures (e.g. private mode) */
  }
}

export function clearAccessToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/** feature 114: read the stored refresh token, if any. */
export function getRefreshToken(): string | null {
  try {
    return window.localStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

/**
 * feature 114: every native login/session-establishing call site now gets
 * BOTH tokens back from its endpoint (additive fields on each response DTO)
 * and should call this instead of `setAccessToken` alone, so silent refresh
 * has something to renew with. `refreshToken` is optional because a handful
 * of session-issuing responses (test/CLI-audience branches, see
 * `tenant-auth.service.ts`'s own doc comment) deliberately omit it.
 */
export function setSession(s: { accessToken: string; refreshToken?: string }): void {
  setAccessToken(s.accessToken);
  if (!s.refreshToken) return;
  try {
    window.localStorage.setItem(REFRESH_KEY, s.refreshToken);
  } catch {
    /* ignore storage failures (e.g. private mode) */
  }
}

/** feature 114: clears both tokens — the sign-out counterpart to `setSession`. */
export function clearSession(): void {
  clearAccessToken();
  try {
    window.localStorage.removeItem(REFRESH_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * feature 114: exchange the stored refresh token for a fresh access+refresh
 * pair, silently. Returns `true` on success (new tokens are already stored
 * by the time this resolves), `false` otherwise (both tokens are cleared,
 * so the caller's own 401 propagates and the existing sign-in redirect
 * behavior is unchanged — refresh only ever REMOVES a failure mode, never
 * introduces a new one).
 *
 * Concurrency (research.md R4 — load-bearing, not incidental): the refresh
 * token is single-use — a second `refresh()` call presenting the same
 * already-rotated-away-from token is treated as a REUSE and revokes the
 * whole chain server-side. Two layers guard against a self-inflicted
 * lockout:
 *   1. Same-tab: `inFlightRefresh` de-dupes concurrent callers in this tab
 *      onto ONE network call.
 *   2. Cross-tab: `navigator.locks` serializes the actual work across every
 *      tab of this origin, with double-checked locking — after acquiring the
 *      lock, re-check whether another tab already refreshed while this one
 *      waited, and skip the network call entirely if so.
 * A browser without Web Locks support falls back to same-tab dedup only — a
 * genuine simultaneous multi-tab race there could trigger one avoidable
 * full-chain revocation (an accepted, recorded limitation: research.md R4).
 */
let inFlightRefresh: Promise<boolean> | null = null;
export function refreshSession(): Promise<boolean> {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = doRefresh().finally(() => {
    inFlightRefresh = null;
  });
  return inFlightRefresh;
}

async function doRefresh(): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    const rt = getRefreshToken();
    if (!rt) return false;
    try {
      const res = await fetch(`${API_BASE}/auth/session-refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: rt }),
      });
      if (!res.ok) {
        // Only a refusal ends the session. A 5xx (a deploy restarting the
        // API) or a 429 (the edge rate limit) says nothing about the token,
        // and clearing it there signed people out for a blip (2026-09-27).
        if (isRefreshRefusal(res.status)) clearSession();
        return false;
      }
      const body = (await res.json()) as { accessToken: string; refreshToken: string };
      setSession(body);
      return true;
    } catch {
      // A network failure is not a refusal — leave the tokens in place so a
      // transient blip doesn't force a sign-out; the caller's original 401
      // still propagates for THIS request.
      return false;
    }
  };

  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return run();

  // Snapshot BEFORE acquiring the lock — this is what makes the check inside
  // "double-checked": if the stored access token has changed by the time we
  // get the lock, some other tab already did the refresh while we waited,
  // and calling run() again would present an already-rotated-away-from
  // refresh token (a reuse — the exact self-inflicted lockout this exists to
  // prevent).
  const beforeAccessToken = getAccessToken();
  return locks.request('landfall-session-refresh', async () => {
    if (getAccessToken() !== beforeAccessToken) {
      // Another tab refreshed while we waited; nothing left to do here.
      return true;
    }
    return run();
  });
}

/**
 * ── REMOVED BY FEATURE 045 (FR-023) ───────────────────────────────────────
 *
 * `getCachedOrgSlug` / `setCachedOrgSlug` / `clearCachedOrgSlug` and their
 * `landfall.lastOrgSlug` key are gone. They existed because a
 * password-authenticated session carried no organization, so the web had to
 * remember which one the person last used in order to place them on a return
 * visit.
 *
 * That is exactly what FR-023 forbids: browser storage is an unauthenticated
 * convenience hint and must not decide where an AUTHENTICATED person lands.
 * The session now carries its own organization pin (`tid`), surfaced as
 * `MeProfile.sessionOrganization`, and that — and only that — places them.
 *
 * The organizations a signed-OUT person is offered on the picker live in
 * `features/auth/orgRecall.ts`, which stores `{slug, displayName, lastUsedAt}`,
 * is bounded to 5 entries and 90 days, and is never consulted for anything but
 * rendering that list.
 */


// ---------------------------------------------------------------------------
// The REQUEST half now lives in `@landfall/warroom-ui` (Landfall Edge T015b).
// ---------------------------------------------------------------------------
//
// `authHeaders`, `orgPath`, `incidentPath`, `parseError`, `fetchJson` and
// `fetchVoid` moved into `libs/warroom-ui/src/api/client.ts` and are RE-EXPORTED
// here, so this app's twenty other api modules are unchanged and there is
// exactly ONE `fetchJson` in the product.
//
// The split is along a real line rather than an arbitrary one. What stays ABOVE
// is everything about a BROWSER SESSION — `import.meta.env` build-time origins,
// the `localStorage` token store, feature 114's cross-tab `navigator.locks`
// silent refresh. The Electron panel has none of that: the daemon owns the edge
// session and the panel holds no token at all
// (`contracts/panel-daemon-ipc.md` — "no verb returns a token or credential").
// What moved is how a request is SHAPED and how a failure is reported, which is
// identical in both hosts — and if the two ever disagreed about how a 401 is
// handled, the disagreement would surface as one of them silently signing a
// responder out mid-incident.
export {
  apiBase,
  authHeaders,
  fetchJson,
  fetchResponse,
  fetchVoid,
  incidentPath,
  orgPath,
  parseError,
  type FetchOptions,
} from '@landfall/warroom-ui';
