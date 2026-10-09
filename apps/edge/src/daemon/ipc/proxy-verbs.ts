// proxy-verbs.ts — `api.request`, the one way the shared war-room surface
// reaches the control plane from inside Landfall Edge
// (specs/20260914-090029-edge-desktop-parity, contracts/transport-seam.md §2).
//
// The renderer is sandboxed with `connect-src 'none'` and holds no token.
// `libs/warroom-ui` makes every HTTP call through its host's `transport`,
// and the panel's transport forwards each one here as `(method, path, body)`
// — never a URL, never a header. This verb then does, in order, the seven
// things §2 lists, and the order is the design:
//
//   1. the ORIGIN is `resolveApiBase()` — the daemon's, never the caller's;
//   2. the path is checked for shape, then `(method, path)` against
//      `proxy-allowlist.ts`; anything else is refused LOCALLY with an audit
//      line, before a session is even chosen;
//   3. the SESSION is chosen by the daemon: the org token when signed in, the
//      incident session for a guest — and a guest only on rows the control
//      plane would accept an incident session for, refused locally otherwise
//      with a reason the page can show ("sign in to use this");
//   4. a 401 on the org token gets ONE refresh and one retry; a 401 on the
//      incident session gets `reason: 'rejoin'` (there is no refresh for it);
//   5. mirror-served rows (`GET …/events` when the daemon follows the room)
//      never touch the network;
//   6. the envelope carries status, ok, body — and no header other than the
//      content type, no cookie, no token;
//   7. nothing is spooled: the page gets the server's answer or a visible
//      failure (spec FR-009 as amended).
//
// Body caps: the request body ≤ 512 KiB serialized (`ipc/server.ts` frames
// at 1 MiB); a blob answer over ~700 KB is refused with `open externally`
// (research R16 — the artifact viewer opens it in the browser instead).
import type { ApiRequestParams, ApiRequestResult, RoomEventsResult } from './protocol';
import { matchProxyRow, type ProxyRow } from './proxy-allowlist';
import type { VerbHandler } from './server';

export const MAX_REQUEST_BODY_BYTES = 512 * 1024;
export const MAX_BLOB_BYTES = 700 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export interface ProxySession {
  kind: 'org' | 'incident';
  token: string;
}

export interface ProxyVerbDeps {
  /** The control plane's origin. Throws when unconfigured, like the daemon's own. */
  apiBase(): string;
  /** The session to authorize with, or `undefined` for neither. */
  session(): ProxySession | undefined;
  /** One refresh of the org session; resolves `true` if the caller should retry. */
  refreshOrgSession(): Promise<boolean>;
  /** Answer a mirror-served row from the mirror, or `undefined` to go to the
   * network (the daemon is not following that incident). */
  mirror(row: ProxyRow, pathname: string, query: URLSearchParams): { events: RoomEventsResult['events']; freshnessMs: number } | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** The audit line per refusal. */
  log?: (message: string) => void;
}

/** Shape rules from §2: absolute-path only, same origin implied, no traversal,
 * no fragment. Returns the parsed pathname and query or `undefined`. */
export function parseProxyPath(path: unknown): { pathname: string; query: URLSearchParams } | undefined {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return undefined;
  if (path.includes('://') || path.includes('..') || path.includes('#') || path.includes('\\')) return undefined;
  try {
    const url = new URL(path, 'https://landfall-edge.invalid');
    if (url.origin !== 'https://landfall-edge.invalid') return undefined;
    return { pathname: url.pathname, query: url.searchParams };
  } catch {
    return undefined;
  }
}

export function createProxyVerbs(deps: ProxyVerbDeps): Record<'api.request', VerbHandler> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const refuse = (status: 401 | 403 | 413, reason: Extract<ApiRequestResult, { outcome: 'rejected-locally' }>['reason'], detail: string): ApiRequestResult => {
    deps.log?.(`api.request refused (${status} ${reason}): ${detail}`);
    return { outcome: 'rejected-locally', status, reason };
  };

  const send = async (
    method: string,
    path: string,
    body: string | undefined,
    token: string,
    accept: 'json' | 'blob',
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: accept === 'blob' ? '*/*' : 'application/json',
      'x-landfall-client': 'edge-companion',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    };
    return fetchImpl(`${deps.apiBase().replace(/\/+$/, '')}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  return {
    'api.request': async (raw: Record<string, unknown>): Promise<ApiRequestResult> => {
      const params = raw as Partial<ApiRequestParams>;
      const method = typeof params.method === 'string' ? params.method.toUpperCase() : '';
      const parsed = parseProxyPath(params.path);
      if (!METHODS.has(method) || !parsed) {
        return refuse(403, 'not an allowed Landfall call', `${method || '?'} ${String(params.path)}`);
      }
      const row = matchProxyRow(method, parsed.pathname);
      if (!row) return refuse(403, 'not an allowed Landfall call', `${method} ${parsed.pathname}`);

      const accept: 'json' | 'blob' = params.accept === 'blob' ? 'blob' : 'json';
      let body: string | undefined;
      if (params.body !== undefined) {
        body = JSON.stringify(params.body);
        if (Buffer.byteLength(body, 'utf8') > MAX_REQUEST_BODY_BYTES) {
          return refuse(413, 'body too large', `${method} ${parsed.pathname}: ${Buffer.byteLength(body, 'utf8')} bytes`);
        }
      }

      // Rule 5 before rule 3: a mirror-served read needs no session at all.
      if (row.mirror && method === 'GET') {
        const served = deps.mirror(row, parsed.pathname, parsed.query);
        if (served) {
          return { outcome: 'answered', status: 200, ok: true, body: served.events, servedFrom: 'mirror', freshnessMs: served.freshnessMs };
        }
      }

      const session = deps.session();
      if (!session) return refuse(401, 'sign in to use this', `${method} ${parsed.pathname}: no session`);
      if (session.kind === 'incident' && row.guest !== 'ok') {
        return refuse(row.guest === '403' ? 403 : 401, 'sign in to use this', `${method} ${parsed.pathname}: guest`);
      }

      const search = parsed.query.toString();
      const target = search ? `${parsed.pathname}?${search}` : parsed.pathname;
      let res = await send(method, target, body, session.token, accept);
      if (res.status === 401 && session.kind === 'org' && (await deps.refreshOrgSession())) {
        const refreshed = deps.session();
        if (refreshed?.kind === 'org') res = await send(method, target, body, refreshed.token, accept);
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (accept === 'blob' && res.ok) {
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.byteLength > MAX_BLOB_BYTES) {
          return refuse(413, 'open externally', `${method} ${parsed.pathname}: ${bytes.byteLength} bytes`);
        }
        return {
          outcome: 'answered',
          status: res.status,
          ok: true,
          body: { base64: bytes.toString('base64'), contentType: contentType || 'application/octet-stream' },
          servedFrom: 'network',
        };
      }

      const text = await res.text();
      let parsedBody: unknown = text;
      if (text.length > 0 && (contentType.includes('json') || /^[\s]*[[{]/.test(text))) {
        try {
          parsedBody = JSON.parse(text);
        } catch {
          parsedBody = text;
        }
      } else if (text.length === 0) {
        parsedBody = null;
      }
      return {
        outcome: 'answered',
        status: res.status,
        ok: res.ok,
        body: parsedBody,
        servedFrom: 'network',
        ...(res.status === 401 && session.kind === 'incident' ? { reason: 'rejoin' as const } : {}),
      };
    },
  };
}
