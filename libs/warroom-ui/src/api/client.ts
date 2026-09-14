// client.ts — the war-room surface's HTTP client (Landfall Edge T015b).
//
// This is `apps/web/src/api/client.ts`'s REQUEST half, moved here and made
// host-driven. The two halves were split along a real line rather than an
// arbitrary one:
//
//   • WHAT STAYED in `apps/web`: `API_BASE`/`SANDBOX_BASE`/`DOCS_BASE` read
//     from `import.meta.env`, the `localStorage` token store, and feature 114's
//     cross-tab `navigator.locks` silent-refresh protocol. Every one of those is
//     a statement about a BROWSER SESSION, and the Edge panel has none: the
//     daemon owns the edge session and the panel holds no token at all
//     (`contracts/panel-daemon-ipc.md` — "no verb returns a token or
//     credential").
//
//   • WHAT MOVED here: how a request is SHAPED and how a failure is reported —
//     `authHeaders`, `orgPath`, `incidentPath`, `parseError`, `fetchJson`,
//     `fetchVoid`. Those are the same in both hosts, and duplicating them would
//     be two implementations of one wire contract.
//
// ⚠️ `apps/web` RE-EXPORTS these rather than keeping a second copy, so its
// twenty other api modules are unchanged and there is exactly one `fetchJson`
// in the product. That is the whole point of the split: if the panel and the
// web app ever disagreed about how a 401 is handled, the disagreement would
// show up as one of them silently signing a responder out mid-incident.
import { warRoomHost } from '../host';

export interface FetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Optional error-message mapper (e.g. friendlier 402/403 messages). */
  mapError?: (status: number, message: string) => string;
}

/** The API origin, from the host. A GETTER, not a constant: `apps/web` knows it
 * at build time and the Edge daemon does not learn it until sign-in. */
export function apiBase(): string {
  return warRoomHost().apiBase.replace(/\/+$/, '');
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
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = warRoomHost().getAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

/** Builds the per-org API prefix: `/o/:slug`. */
export function orgPath(slug: string): string {
  return `${apiBase()}/o/${encodeURIComponent(slug)}`;
}

/** Builds the per-incident API prefix: `/o/:slug/incidents/:id`. */
export function incidentPath(slug: string, incident: string): string {
  return `${orgPath(slug)}/incidents/${encodeURIComponent(incident)}`;
}

/**
 * On a 401, ask the host to refresh ONCE and report whether to retry.
 *
 * A host with no `refreshSession` returns `false` immediately — byte-identical
 * to the behaviour before feature 114 existed, and the correct answer for the
 * panel, whose token is the daemon's problem rather than the renderer's.
 */
async function maybeRefreshAndRetry(res: Response): Promise<boolean> {
  if (res.status !== 401) return false;
  const refresh = warRoomHost().refreshSession;
  if (!refresh) return false;
  return refresh();
}

/**
 * THE one network call in this module (and one of three in the lib —
 * `apps/edge/test/lib-network-sites.spec.ts`). A host that supplies
 * `transport` (the Edge panel) gets the identical `init` and answers with a
 * real `Response`; every function above and below is unchanged by which path
 * was taken (specs/20260914-090029-edge-desktop-parity, transport-seam §1).
 */
function request(url: string, options: FetchOptions): Promise<Response> {
  const init = {
    method: options.method ?? 'GET',
    headers: authHeaders(),
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  };
  const transport = warRoomHost().transport;
  return transport ? transport.request(url, init) : fetch(url, init);
}

/**
 * Authenticated JSON fetch. Throws `Error` with a server-provided (or mapped)
 * message on non-2xx. Use {@link fetchVoid} when the response body is
 * irrelevant.
 */
export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  let res = await request(url, options);
  if (!res.ok && (await maybeRefreshAndRetry(res))) {
    res = await request(url, options);
  }
  if (!res.ok) {
    const message = await parseError(res);
    throw new Error(options.mapError ? options.mapError(res.status, message) : message);
  }
  return (await res.json()) as T;
}

/**
 * The raw `Response`, with the same auth header and the same one-refresh-
 * on-401 the JSON helpers apply — for the few routes that stream a file or
 * whose non-2xx body is data rather than a message (audit/architecture
 * exports, the marketplace uninstall's 409). Goes through the host transport
 * like everything else (specs/20260914-090029-edge-desktop-parity, P3a): a
 * module that called `fetch` with a hand-rolled bearer would bypass the seam
 * and, in the Edge renderer, the CSP.
 */
export async function fetchResponse(url: string, options: FetchOptions = {}): Promise<Response> {
  let res = await request(url, options);
  if (!res.ok && (await maybeRefreshAndRetry(res))) {
    res = await request(url, options);
  }
  return res;
}

export async function fetchVoid(url: string, options: FetchOptions = {}): Promise<void> {
  let res = await request(url, options);
  if (!res.ok && (await maybeRefreshAndRetry(res))) {
    res = await request(url, options);
  }
  if (!res.ok) {
    const message = await parseError(res);
    throw new Error(options.mapError ? options.mapError(res.status, message) : message);
  }
}
