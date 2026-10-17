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

/** Waits before each GET retry, in ms: together they outlast the edge's 10 s
 * rate-limit window, which is what a burst has to age out of. */
const GET_RETRY_DELAYS_MS = [1000, 3000, 7000];

function retryDelayMs(attempt: number, retryAfter: string | null): number {
  const base = GET_RETRY_DELAYS_MS[attempt] ?? 0;
  const hinted = Number(retryAfter) * 1000;
  const floor = Number.isFinite(hinted) && hinted > 0 ? Math.max(base, Math.min(hinted, 10_000)) : base;
  // Jitter, so the requests one burst lost do not all come back in the same second.
  return floor + Math.random() * floor * 0.3;
}

/** Retries one page may spend per window, across every request it makes. */
const GET_RETRY_BUDGET = 8;
const GET_RETRY_WINDOW_MS = 10_000;
const retriesSpent: number[] = [];

/**
 * Whether one more retry fits this page's budget, spending it if so. Retrying
 * helps a burst's tail; under a sustained refusal it only adds load. A room whose
 * socket had dropped polled about 50 requests per 10 s, a third refused, and each
 * refusal came back up to three more times. Past the budget a failure is returned
 * at once, and a polled query simply tries again on its next tick.
 */
export function spendRetry(now: number = Date.now()): boolean {
  while (retriesSpent.length > 0 && retriesSpent[0]! <= now - GET_RETRY_WINDOW_MS) retriesSpent.shift();
  if (retriesSpent.length >= GET_RETRY_BUDGET) return false;
  retriesSpent.push(now);
  return true;
}

/** For tests: forget retries spent so far. */
export function __resetRetryBudgetForTests(): void {
  retriesSpent.length = 0;
}

/**
 * An answer worth sending a GET again for: the edge refusing for rate, or the
 * edge/proxy saying the app is not answering right now (a deploy recreating the
 * container, a restart). Every one is "not now" rather than "not this", and a
 * GET is safe to repeat. They share the page's retry budget, so a sustained
 * outage costs a bounded number of extra requests, not a multiple of the load.
 * 500 is NOT here: that is the app failing on this request, and asking again
 * unchanged will mostly get the same answer.
 */
function retryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/**
 * Sends a GET again when the edge refused it for rate (429), the app was not
 * answering (502/503/504, see `retryableStatus`), or the browser
 * could not read the answer at all. The second case is the same refusal seen
 * from a page: the edge's 429 carries no CORS headers, so `fetch` rejects
 * with "Failed to fetch" instead of returning it. Opening a war room is about
 * forty GETs in a few seconds, and everyone behind one address (an office, or
 * two browsers and two agents on one laptop) shares 60 per 10 s, so the last
 * few of a room load were refused and a card said "Could not open this
 * artifact: Failed to fetch" for good. Writes are never repeated: a POST whose
 * answer was lost may still have happened.
 *
 * Makes no network call itself; each of the lib's sanctioned sites passes its
 * own `send`.
 */
export async function withGetRetry(method: string, send: () => Promise<Response>): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = method !== 'GET' || attempt >= GET_RETRY_DELAYS_MS.length;
    let res: Response;
    try {
      res = await send();
    } catch (err) {
      if (last || !spendRetry()) throw err;
      await new Promise((r) => setTimeout(r, retryDelayMs(attempt, null)));
      continue;
    }
    if (!retryableStatus(res.status) || last || !spendRetry()) return res;
    await new Promise((r) => setTimeout(r, retryDelayMs(attempt, res.headers.get('retry-after'))));
  }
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
  return withGetRetry(init.method, () => (transport ? transport.request(url, init) : fetch(url, init)));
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
