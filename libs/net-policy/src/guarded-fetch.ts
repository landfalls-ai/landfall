// guarded-fetch.ts — specs/107-url-read-time-revalidation (epic #331).
//
// The read-time counterpart to #332's write-time `checkUrlFields`: a
// `fetch`-shaped function (matches `typeof fetch`, the exact seam
// `FactoryDeps.fetchImpl` in `@landfall/signals` and `VerifyContext.fetchImpl`
// in `@landfall/integrations` already expect) backed by `safeFetch`, so a
// telemetry plugin's REAL request — not just the value saved at configure
// time — is re-validated against the SAME address policy. This is what
// closes the gap a DNS-rebinding attacker would otherwise have: an address
// that was public when an admin saved the connection is not guaranteed to
// still be public days later when an investigation actually queries it.
//
// ── Why this cannot be the seam for every HTTP-shaped plugin ────────────────
// `safeFetch` (and therefore this wrapper) BUFFERS the entire response body
// before returning — that is what lets it enforce a byte cap and read a
// simple string/JSON body. A transport that needs a REAL streaming response
// (Server-Sent Events, a chunked body consumed incrementally) cannot be
// guarded this way without breaking streaming outright. The MCP-server source
// is exactly this shape (`StreamableHTTPClientTransport`'s SSE responses and
// `DELETE` session teardown) and is deliberately EXCLUDED from this seam —
// see `libs/signals/src/plugins/mcp/factory.ts`'s own header comment for how
// it is guarded instead (an address check once, before the transport is
// constructed, rather than on every request).
import { safeFetch, SafeFetchError, type SafeFetchOptions } from './safe-fetch';

export type GuardedFetchOptions = Pick<
  SafeFetchOptions,
  | 'allowInsecureHttp'
  | 'allowPlainHttpToPrivate'
  | 'allowedPrivateCidrs'
  | 'addressPolicy'
  | 'maxBytes'
  | 'timeoutMs'
  | 'maxRedirects'
  | 'classifyAddressOverride'
  | 'classifyHostnameOverride'
>;

/** Methods `guardedFetch` accepts. Every plugin it guards today (Loki,
 * Prometheus, Grafana, Sentry, Coralogix, Datadog's SDK) only ever issues GET
 * or POST — anything else is refused explicitly rather than silently
 * mishandled, the same fail-closed posture as every other refusal here. */
function readMethod(input: Parameters<typeof fetch>[0], init?: RequestInit): 'GET' | 'POST' {
  const raw = (init?.method ?? (input instanceof Request ? input.method : undefined) ?? 'GET').toUpperCase();
  if (raw === 'GET' || raw === 'POST') return raw;
  throw new SafeFetchError('transport_error', `guardedFetch only supports GET/POST (got ${raw})`);
}

function readUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function readHeaders(input: Parameters<typeof fetch>[0], init?: RequestInit): Record<string, string> {
  const merged = new Headers(input instanceof Request ? input.headers : undefined);
  if (init?.headers) new Headers(init.headers).forEach((value, key) => merged.set(key, value));
  const out: Record<string, string> = {};
  merged.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

async function readBody(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<string | undefined> {
  if (init?.body !== undefined && init.body !== null) return typeof init.body === 'string' ? init.body : String(init.body);
  if (input instanceof Request && input.body) return input.text();
  return undefined;
}

/**
 * A `typeof fetch`-compatible function backed by `safeFetch`. Every call is
 * re-validated from scratch (scheme, hostname, a fresh DNS resolution, every
 * redirect hop) under `options`' policy — never a cached verdict from
 * configure time. Returns a real `Response` so a plugin's existing
 * `r.ok`/`r.status`/`r.json()`/`r.text()`/`r.headers.get(...)` calls need no
 * changes at all.
 *
 * A refusal (forbidden address, timeout, oversized body, …) THROWS — the same
 * failure mode the global `fetch` uses for a network-level failure (a DNS
 * failure or a connection refusal), never a `Response` with an error status,
 * because refusing a destination is not the provider answering, it is
 * Landfall's own server declining to ask.
 */
export function guardedFetch(options: GuardedFetchOptions): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const method = readMethod(input, init);
    const url = readUrl(input);
    const headers = readHeaders(input, init);
    const body = await readBody(input, init);

    const result = await safeFetch(url, { ...options, method, headers, body });
    return new Response(result.body, {
      status: result.status,
      headers: result.headers,
    });
  }) as typeof fetch;
}
