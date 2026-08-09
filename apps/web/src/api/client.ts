// Shared HTTP client: base URL, bearer-token storage, and a typed fetch
// helper every domain module builds on.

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

export async function parseError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown; error?: unknown };
    const msg = body.message ?? body.error;
    if (typeof msg === 'string' && msg.length > 0) {
      return msg;
    }
  } catch {
    /* fall through to status text */
  }
  return `Request failed (${res.status})`;
}

export function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = getAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/** Builds the per-org API prefix: `/o/:slug`. */
export function orgPath(slug: string): string {
  return `${API_BASE}/o/${encodeURIComponent(slug)}`;
}

/** Builds the per-incident API prefix: `/o/:slug/incidents/:id`. */
export function incidentPath(slug: string, incident: string): string {
  return `${orgPath(slug)}/incidents/${encodeURIComponent(incident)}`;
}

interface FetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Optional error-message mapper (e.g. friendlier 402/403 messages). */
  mapError?: (status: number, message: string) => string;
}

/**
 * Authenticated JSON fetch. Throws `Error` with a server-provided (or mapped)
 * message on non-2xx. Use `fetchVoid` when the response body is irrelevant.
 */
export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: authHeaders(),
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) {
    const message = await parseError(res);
    throw new Error(options.mapError ? options.mapError(res.status, message) : message);
  }
  return (await res.json()) as T;
}

export async function fetchVoid(url: string, options: FetchOptions = {}): Promise<void> {
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: authHeaders(),
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) {
    const message = await parseError(res);
    throw new Error(options.mapError ? options.mapError(res.status, message) : message);
  }
}
