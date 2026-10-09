// safe-fetch.ts — feature 043, task T023, FR-031..FR-036.
//
// The guarded fetch used for EVERY request to an organization-supplied URL:
// discovery, JWKS, token exchange, userinfo — and identically for every
// redirect hop. It is injected into `openid-client` through its `customFetch`
// hook, so it IS the library's network layer rather than a parallel one. That
// was the decisive property in choosing the library (research Decision 5).
//
// ── Why this is hand-written (Principle I prefers adoption) ────────────────
// No maintained Node library implements the full control set here. The two
// closest — `ssrf-req-filter` and `request-filtering-agent` — cover address
// classification but neither re-validates redirect hops, and neither pins the
// validated IP for the connection. Adopting a partial library and hand-writing
// the rest yields two places to get it wrong instead of one, and obscures which
// controls are actually in force. Recorded in plan.md §Complexity Tracking.
//
// ── The control that is easy to miss: DNS rebinding ───────────────────────
// Validating a hostname and then *connecting by hostname* is not a control, it
// is a race. The resolver is consulted twice — once by the check, once by the
// connection — and an attacker who controls the authoritative DNS for their own
// domain can answer differently each time. So the address is resolved ONCE,
// every returned address is validated, and the connection is made to the
// validated address with `Host` and TLS SNI preserved.

import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { promises as dnsPromises } from 'node:dns';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { addressInCidrs } from './cidr';
import { classifyAddress, classifyHostname, type AddressPolicy, type IpRefusalReason } from './ip-policy';

/** Why a fetch was refused. Audited; never returned to an unauthenticated caller. */
export type FetchRefusalReason =
  | 'scheme_not_https'
  | 'invalid_url'
  | 'hostname_refused'
  | 'address_refused'
  | 'dns_failure'
  | 'too_many_redirects'
  | 'redirect_without_location'
  | 'response_too_large'
  | 'unexpected_content_type'
  | 'timeout'
  | 'transport_error'
  | 'http_error';

export class SafeFetchError extends Error {
  constructor(
    readonly reason: FetchRefusalReason,
    message: string,
    /** The address class that caused an `address_refused`, for the audit entry. */
    readonly addressReason?: IpRefusalReason,
  ) {
    super(message);
    this.name = 'SafeFetchError';
  }
}

export interface SafeFetchOptions {
  /** Permits `http://`. Only ever true in local development (FR-031). */
  allowInsecureHttp?: boolean;
  /**
   * Permits `http://` in ANY environment, production included, but only when
   * EVERY address the URL resolves to is an RFC 1918 private address
   * (10/8, 172.16/12, 192.168/16) or an IPv6 unique-local address (fc00::/7),
   * including the IPv4-mapped spellings of those. Loopback, link-local (and so
   * the cloud metadata service), carrier-grade NAT and every public address
   * are still refused over plain http, whatever the {@link addressPolicy} tier
   * would otherwise allow.
   *
   * Set only from a connection's own admin-controlled `allowPlainHttpPrivate`
   * setting (a self-hosted Prometheus/Loki/Grafana/remote source on the same
   * private network), never from a request body. It narrows plain http to the
   * one reading that has a legitimate use: traffic that never leaves the
   * organization's own network. It widens no address class; the tier still
   * decides which addresses are reachable at all.
   *
   * Every redirect hop is judged by the same rule, from scratch.
   *
   * Has NO effect without {@link allowedPrivateCidrs}: on a multi-tenant
   * deployment an RFC 1918 address is the platform's own network, so the
   * deployment must name the exact ranges this traffic may reach.
   */
  allowPlainHttpToPrivate?: boolean;
  /**
   * The CIDR ranges plain http under {@link allowPlainHttpToPrivate} may reach
   * (the deployment's `INTEGRATIONS_PRIVATE_HTTP_CIDRS`). Every resolved address,
   * on every hop, must be inside one of them AND be private/unique-local, so
   * listing a loopback, link-local or public range permits nothing. Empty or
   * absent => plain http is refused.
   */
  allowedPrivateCidrs?: readonly string[];
  /**
   * specs/106-url-ssrf-boundary (epic #331 review finding E1, operator-
   * resolved): which {@link AddressPolicy} tier governs this call.
   * `'public-only'` (default) — every private/internal/reserved address is
   * refused. `'allow-private'` — a self-hosted-infrastructure provider
   * (Prometheus/Loki/Grafana/remote-source) may name a private-network
   * address or hostname. Cloud metadata (`link-local`) and loopback-in-
   * production stay refused under EITHER tier — see `ip-policy.ts`'s header
   * comment. Callers choose the tier per adapter/provider, never per request
   * body field.
   */
  addressPolicy?: AddressPolicy;
  /** Hard cap on the response body, in bytes. The read is ABORTED at the cap. */
  maxBytes?: number;
  /** Per-request budget, in milliseconds. */
  timeoutMs?: number;
  /** Redirect hops permitted; every hop is re-validated. */
  maxRedirects?: number;
  /** Acceptable `Content-Type` prefixes. Empty ⇒ no content-type check. */
  acceptContentTypes?: string[];
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /**
   * Records every destination actually connected to. The SSRF battery asserts
   * from this that NO connection was attempted to a forbidden address — a test
   * that only checks the thrown error cannot distinguish "refused before
   * connecting" from "connected, then refused", and only the first is a control.
   */
  onConnect?: (info: { url: string; address: string; family: number }) => void;
  /**
   * **TEST SEAM. Never supplied by production code.**
   *
   * A hostile-server test has to stand its server up somewhere, and every
   * address available to it — `127.0.0.1` included — is one the real policy
   * correctly refuses. Rather than weaken the policy with a config flag that
   * could reach a deployed environment, the classifier itself is injectable
   * and defaults to the real one.
   *
   * A test substitutes a classifier that permits its own listener and delegates
   * everything else to {@link classifyAddress} — so the redirect-into-metadata
   * and mixed-resolution cases are still being judged by the production rules.
   * A grep for this option across the `apps` and `libs` source trees should
   * find it only in tests.
   */
  classifyAddressOverride?: (address: string, policy?: AddressPolicy) => ReturnType<typeof classifyAddress>;
  /** TEST SEAM, as above, for the pre-resolution hostname rules. */
  classifyHostnameOverride?: (hostname: string, policy?: AddressPolicy) => ReturnType<typeof classifyHostname>;
}

/** Defaults from contracts/auth-flows.md §6. */
export const DEFAULTS = {
  maxBytes: 256 * 1024,
  timeoutMs: 5_000,
  maxRedirects: 3,
  connectTimeoutMs: 3_000,
} as const;

/** Size caps per fetch kind. The read is aborted AT the cap, not after it. */
export const SIZE_CAPS = {
  discovery: 64 * 1024,
  jwks: 256 * 1024,
  token: 64 * 1024,
} as const;

/** Named in the refusal a self-hosted provider's admin sees, so the message
 * points at the one setting that changes the answer. */
export const PLAIN_HTTP_PRIVATE_HINT =
  'an org admin can allow plain http to a private address on this connection';

/**
 * True when `address` is one plain http may reach under
 * {@link SafeFetchOptions.allowPlainHttpToPrivate}: an RFC 1918 private or
 * IPv6 unique-local address, and nothing else. Judged by the REAL, strict
 * classifier (never a test override), so the answer is exactly "the strict
 * tier refuses this address for being private", which excludes loopback,
 * link-local, CGNAT, reserved and public addresses by construction.
 */
export function isPlainHttpPrivateAddress(address: string): boolean {
  const verdict = classifyAddress(address.replace(/^\[|\]$/g, ''), 'public-only');
  return !verdict.allowed && (verdict.reason === 'private' || verdict.reason === 'unique-local');
}

export interface SafeFetchResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Every URL in the redirect chain, in order, starting with the request. */
  chain: string[];
}

/**
 * Validate a URL's scheme and hostname, then resolve it and validate every
 * address it resolves to.
 *
 * A name resolving to a MIX of permitted and forbidden addresses is refused
 * outright rather than filtered down to the permitted ones. Filtering would
 * accept a name whose owner has demonstrated intent to reach a forbidden
 * destination, and would leave the outcome dependent on resolver ordering.
 */
export async function resolveAndValidate(
  rawUrl: string,
  opts: Pick<
    SafeFetchOptions,
    | 'allowInsecureHttp'
    | 'allowPlainHttpToPrivate'
    | 'allowedPrivateCidrs'
    | 'addressPolicy'
    | 'classifyAddressOverride'
    | 'classifyHostnameOverride'
  > = {},
): Promise<{ url: URL; address: string; family: number }> {
  const tier: AddressPolicy = opts.addressPolicy ?? 'public-only';
  const classifyAddressFn = opts.classifyAddressOverride ?? classifyAddress;
  const classifyHostnameFn = opts.classifyHostnameOverride ?? classifyHostname;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeFetchError('invalid_url', `not a valid URL: ${rawUrl}`);
  }

  // Plain http reached ONLY through the per-connection private-network opt-in:
  // every address below must then also pass `isPlainHttpPrivateAddress`. The
  // local-dev `allowInsecureHttp` path is unchanged and takes precedence.
  const plainHttpPrivateOnly =
    url.protocol === 'http:' && !opts.allowInsecureHttp && opts.allowPlainHttpToPrivate === true;

  if (url.protocol !== 'https:') {
    const httpPermitted =
      url.protocol === 'http:' && (opts.allowInsecureHttp === true || opts.allowPlainHttpToPrivate === true);
    if (!httpPermitted) {
      // A self-hosted provider (the allow-private tier) is the one case with a
      // setting that changes this answer, so the message names it there.
      const hint = url.protocol === 'http:' && tier === 'allow-private' ? `; ${PLAIN_HTTP_PRIVATE_HINT}` : '';
      throw new SafeFetchError(
        'scheme_not_https',
        `only https is permitted for provider URLs (got ${url.protocol.replace(':', '')})${hint}`,
      );
    }
  }

  const allowedCidrs = opts.allowedPrivateCidrs ?? [];
  const requirePlainHttpPrivate = (address: string): void => {
    if (!plainHttpPrivateOnly) return;
    // Both, always: the address class (never loopback/link-local/CGNAT/public,
    // whatever the deployment lists) AND the deployment's named ranges.
    if (!isPlainHttpPrivateAddress(address) || !addressInCidrs(address, allowedCidrs)) {
      throw new SafeFetchError(
        'scheme_not_https',
        `only https is permitted for provider URLs; plain http is allowed on this connection only to a private address inside this deployment's allowed ranges, and ${url.hostname} is not one`,
      );
    }
  };

  const hostVerdict = classifyHostnameFn(url.hostname, tier);
  if (!hostVerdict.allowed) {
    throw new SafeFetchError(
      'hostname_refused',
      `refused hostname: ${url.hostname}`,
      hostVerdict.reason,
    );
  }

  // An address literal needs no resolution — it has already been classified.
  const literalHost = url.hostname.replace(/^\[|\]$/g, '');
  const literalVerdict = classifyAddressFn(literalHost, tier);
  if (literalVerdict.allowed) {
    requirePlainHttpPrivate(literalHost);
    return { url, address: literalHost, family: literalHost.includes(':') ? 6 : 4 };
  }

  let addresses: LookupAddress[];
  try {
    addresses = await dnsPromises.lookup(url.hostname, { all: true, verbatim: true });
  } catch (error) {
    throw new SafeFetchError(
      'dns_failure',
      `could not resolve ${url.hostname}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (addresses.length === 0) {
    throw new SafeFetchError('dns_failure', `${url.hostname} resolved to no addresses`);
  }

  // EVERY address must pass. A partial pass is a refusal.
  for (const entry of addresses) {
    const verdict = classifyAddressFn(entry.address, tier);
    if (!verdict.allowed) {
      throw new SafeFetchError(
        'address_refused',
        `${url.hostname} resolves to a forbidden address`,
        verdict.reason,
      );
    }
    // Over plain http, EVERY address must also be private/unique-local. A name
    // answering with one private and one CGNAT/public address is refused,
    // for the same reason a mixed resolution is refused above.
    requirePlainHttpPrivate(entry.address);
  }

  const chosen = addresses[0]!;
  return { url, address: chosen.address, family: chosen.family };
}

/**
 * Fetch an organization-supplied URL under the full control set.
 *
 * Every redirect hop is re-validated from scratch — scheme, hostname, and a
 * fresh resolution — because a chain is exactly how a permitted first hop is
 * turned into a forbidden destination.
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const maxRedirects = options.maxRedirects ?? DEFAULTS.maxRedirects;
  const maxBytes = options.maxBytes ?? DEFAULTS.maxBytes;
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;

  const chain: string[] = [];
  let current = rawUrl;
  let method = options.method ?? 'GET';
  let body = options.body;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const { url, address, family } = await resolveAndValidate(current, options);
    chain.push(url.toString());

    const response = await connectAndRead(url, address, family, {
      ...options,
      method,
      body,
      timeoutMs,
      maxBytes,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers['location'];
      if (!location) {
        throw new SafeFetchError(
          'redirect_without_location',
          `provider returned ${response.status} with no Location header`,
        );
      }
      if (hop === maxRedirects) {
        throw new SafeFetchError(
          'too_many_redirects',
          `redirect chain exceeded ${maxRedirects} hops`,
        );
      }
      current = new URL(location, url).toString();
      // A 303, or a 301/302 on a POST, becomes a GET — matching fetch semantics
      // and, more importantly, not replaying a token request (with its client
      // secret) at a destination the provider chose.
      if (response.status === 303 || (method === 'POST' && response.status !== 307 && response.status !== 308)) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }

    const contentType = (response.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const accept = options.acceptContentTypes;
    if (accept && accept.length > 0 && !accept.some((t) => contentType === t.toLowerCase())) {
      throw new SafeFetchError(
        'unexpected_content_type',
        `expected one of [${accept.join(', ')}], got "${contentType || '(none)'}"`,
      );
    }

    return { ...response, chain };
  }

  throw new SafeFetchError('too_many_redirects', `redirect chain exceeded ${maxRedirects} hops`);
}

/**
 * Perform one hop: connect to the ALREADY-VALIDATED address, preserving `Host`
 * and TLS SNI so the server still serves the right virtual host and the
 * certificate still validates against the hostname.
 *
 * ── Why `node:http(s).request` and not global `fetch` ─────────────────────
 * Node's global `fetch` is undici, and undici does **not** honour a Node
 * `Agent` — the `agent` option is silently ignored. A pin that is silently
 * ignored is worse than no pin, because the code reads as though the control
 * is in force. `http.request`/`https.request` accept a `lookup` override that
 * genuinely decides the socket's destination, so that is what is used.
 */
async function connectAndRead(
  url: URL,
  address: string,
  family: number,
  options: SafeFetchOptions & { timeoutMs: number; maxBytes: number },
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  options.onConnect?.({ url: url.toString(), address, family });

  const isHttps = url.protocol === 'https:';
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const transport = isHttps
    ? (require('node:https') as typeof import('node:https'))
    : (require('node:http') as typeof import('node:http'));

  // THE PIN. `lookup` is overridden to hand back the address we already
  // validated, so the socket cannot go anywhere else — there is no second
  // resolution, and therefore no window for a rebinding answer.
  const pinnedLookup = ((
    _hostname: string,
    lookupOptions: unknown,
    callback: unknown,
  ): void => {
    const cb = (typeof lookupOptions === 'function' ? lookupOptions : callback) as (
      err: NodeJS.ErrnoException | null,
      addr: string | LookupAddress[],
      fam?: number,
    ) => void;
    const all = typeof lookupOptions === 'object' && lookupOptions !== null
      ? (lookupOptions as { all?: boolean }).all === true
      : false;
    if (all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  }) as unknown as typeof dnsLookup;

  const AgentCtor = isHttps ? HttpsAgent : HttpAgent;
  const agent = new AgentCtor({ keepAlive: false, lookup: pinnedLookup });

  return new Promise((resolve, reject) => {
    const request = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: options.method ?? 'GET',
        agent,
        lookup: pinnedLookup,
        // TLS SNI + certificate validation still use the NAME, not the pinned
        // address, so pinning does not weaken transport security.
        ...(isHttps ? { servername: url.hostname } : {}),
        headers: {
          accept: 'application/json',
          host: url.host,
          ...(options.headers ?? {}),
          ...(options.body !== undefined
            ? { 'content-length': String(Buffer.byteLength(options.body)) }
            : {}),
        },
        timeout: options.timeoutMs,
      },
      (response) => {
        const declared = Number(response.headers['content-length'] ?? Number.NaN);
        if (Number.isFinite(declared) && declared > options.maxBytes) {
          response.destroy();
          reject(
            new SafeFetchError(
              'response_too_large',
              `response declares ${declared} bytes; the cap is ${options.maxBytes}`,
            ),
          );
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        response.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > options.maxBytes) {
            // ABORT AT THE CAP. An unbounded body must cost us the cap and
            // nothing more — buffering it all and measuring afterwards would
            // make the cap decorative.
            response.destroy();
            request.destroy();
            reject(
              new SafeFetchError(
                'response_too_large',
                `response exceeded the ${options.maxBytes}-byte cap`,
              ),
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          const headers: Record<string, string> = {};
          for (const [key, value] of Object.entries(response.headers)) {
            if (value === undefined) continue;
            headers[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
          }
          resolve({
            status: response.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        response.on('error', (error) => {
          reject(new SafeFetchError('transport_error', `response stream failed: ${error.message}`));
        });
      },
    );

    // A whole-request budget, not merely a socket-idle one: a provider that
    // trickles bytes forever is as much a denial of service as one that never
    // answers.
    const budget = setTimeout(() => {
      request.destroy(
        new SafeFetchError('timeout', `request to ${url.host} exceeded ${options.timeoutMs}ms`),
      );
    }, options.timeoutMs);

    request.on('timeout', () => {
      request.destroy(
        new SafeFetchError('timeout', `connection to ${url.host} timed out`),
      );
    });
    request.on('error', (error: Error) => {
      clearTimeout(budget);
      agent.destroy();
      if (error instanceof SafeFetchError) reject(error);
      else
        reject(
          new SafeFetchError('transport_error', `request to ${url.host} failed: ${error.message}`),
        );
    });
    request.on('close', () => {
      clearTimeout(budget);
      agent.destroy();
    });

    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

/** {@link safeFetch}, parsing the body as JSON. */
export async function safeFetchJson<T = unknown>(
  url: string,
  options: SafeFetchOptions = {},
): Promise<{ status: number; json: T; chain: string[] }> {
  const result = await safeFetch(url, {
    acceptContentTypes: ['application/json', 'application/jwk-set+json'],
    ...options,
  });
  if (result.status < 200 || result.status >= 300) {
    throw new SafeFetchError('http_error', `provider responded ${result.status}`);
  }
  try {
    return { status: result.status, json: JSON.parse(result.body) as T, chain: result.chain };
  } catch {
    throw new SafeFetchError('unexpected_content_type', 'provider response was not valid JSON');
  }
}
