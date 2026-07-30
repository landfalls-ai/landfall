// Shared HTTP client: base URL, bearer-token storage, and a typed fetch
// helper every domain module builds on.

export const API_BASE: string =
  (import.meta.env.VITE_API_BASE as string | undefined) ?? 'http://localhost:3001';

/** Feature 036 — the first-run guided demo's hosted, public LocalStack sandbox. */
export const SANDBOX_BASE: string =
  (import.meta.env.VITE_SANDBOX_BASE as string | undefined) ?? 'http://localhost:4566';

const TOKEN_KEY = 'landfall.accessToken';
const LAST_ORG_KEY = 'landfall.lastOrgSlug';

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
 * The org the caller last entered (feature 037) — set whenever they select
 * or create one, read on the next visit so a returning, already-signed-in
 * user lands straight back in their workspace instead of re-picking every
 * time. Purely a UX shortcut: the org dashboard itself still authorizes
 * every read, so a stale/revoked cached slug just 403s there, same as
 * following a stale bookmark would.
 */
export function getCachedOrgSlug(): string | null {
  try {
    return window.localStorage.getItem(LAST_ORG_KEY);
  } catch {
    return null;
  }
}

export function setCachedOrgSlug(slug: string): void {
  try {
    window.localStorage.setItem(LAST_ORG_KEY, slug);
  } catch {
    /* ignore storage failures (e.g. private mode) */
  }
}

export function clearCachedOrgSlug(): void {
  try {
    window.localStorage.removeItem(LAST_ORG_KEY);
  } catch {
    /* ignore */
  }
}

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
