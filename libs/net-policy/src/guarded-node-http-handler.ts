// guarded-node-http-handler.ts — specs/334-aws-endpoint-guard (epic #331).
//
// A `requestHandler` an AWS SDK v3 client accepts, guarding a tenant-supplied
// `endpoint` override the SAME way `safeFetch` guards every other tenant-
// supplied URL — but for the AWS SDK's own transport, which is NOT
// `fetch`-shaped (it is Smithy's `HttpHandler` contract: `handle`/
// `updateHttpClientConfig`/`httpHandlerConfigs`).
//
// ── M9: the call into `resolveAndValidate` must pass a real URL STRING ─────
// `resolveAndValidate` does `new URL(rawUrl)` internally; a Smithy `HttpRequest`
// hands protocol/hostname/port as SEPARATE fields, so they are reconstructed
// into a full URL string here before ever calling it — a bare hostname or a
// nonexistent `{protocol}` option (an earlier draft of this contract's
// mistake) throws `invalid_url` for every single request.
//
// ── M10 (SECURITY-CRITICAL): classify-then-connect-by-hostname is a TOCTOU
// SSRF bypass, not a simplification ─────────────────────────────────────────
// Validating `request.hostname` and then handing that SAME hostname to a
// freshly-constructed, unpinned `NodeHttpHandler` would let the handler's own
// DNS resolution answer DIFFERENTLY than the one just validated — the
// resolver is consulted twice, and an attacker who controls the authoritative
// DNS for their own domain can answer differently each time (a real, doubled
// window: check, THEN a separate connect that re-resolves). This handler
// closes it the identical way `safe-fetch.ts`'s `connectAndRead` already
// does: resolve+validate ONCE, then PIN the actual socket to that exact,
// already-validated address via the Node `Agent`'s `lookup` override — the
// SigV4 signature covers headers/body, not which IP the socket ultimately
// reached, so it is not a substitute for pinning (the epic's own named attack
// target, 169.254.169.254 IMDSv1, answers an UNSIGNED GET; signature validity
// is irrelevant to it).
//
// ── S5: duck-typed, not the `@smithy/types`/`@smithy/core` `HttpHandler` type
// ────────────────────────────────────────────────────────────────────────────
// `HttpHandler` is NOT exported from `@smithy/types` in the versions this
// monorepo has installed — it is an `@internal`-tagged type living in
// `@smithy/core/protocols`, and 4 distinct `@smithy/node-http-handler`
// versions are resolved simultaneously across the various `@aws-sdk/client-*`
// packages. Importing that internal type would be fragile across them. This
// file instead accepts/returns plain, STABLE fields (`method`, `protocol`,
// `hostname`, `port`) any Smithy `HttpRequest` implementation has carried
// since v3 shipped, and returns an object that structurally satisfies
// whichever `HttpHandler` shape the calling SDK package's own resolved
// `@smithy/types` expects — AWS SDK v3 accepts a `requestHandler` this way
// (duck-typed at runtime, never checked against one specific package
// instance), so this works uniformly across all of them.
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { devExemptAddressPolicy, devExemptHostnamePolicy } from './dev-exemption';
import { classifyAddress, classifyHostname } from './ip-policy';
import { resolveAndValidate, type SafeFetchOptions } from './safe-fetch';

/** The stable subset of a Smithy `HttpRequest` this guard actually reads.
 * Deliberately NOT imported from `@smithy/types`/`@smithy/core` — see this
 * file's header (S5). */
export interface GuardedAwsRequestLike {
  protocol: string; // e.g. "https:" (colon included, matching WHATWG URL.protocol)
  hostname: string;
  port?: number;
}

export type GuardedAwsHandlerOptions = Pick<
  SafeFetchOptions,
  'allowInsecureHttp' | 'addressPolicy' | 'classifyAddressOverride' | 'classifyHostnameOverride'
>;

/**
 * A full, `resolveAndValidate`-acceptable URL string from a Smithy request's
 * separate protocol/hostname/port fields (M9). The PATH is deliberately
 * synthetic (`/`) — path/query are irrelevant to address/scheme
 * classification, and this string is used ONLY for that classification; the
 * real request (with its real path/query, untouched) is still sent by the
 * delegated `NodeHttpHandler` below.
 */
function endpointUrlFor(request: GuardedAwsRequestLike): string {
  const port = request.port ? `:${request.port}` : '';
  return `${request.protocol}//${request.hostname}${port}/`;
}

/** The exact pinning technique `safe-fetch.ts`'s `connectAndRead` uses:
 * `lookup` hands back the ALREADY-VALIDATED address, so the agent's socket
 * cannot go anywhere else — no second resolution, no rebinding window. */
function pinnedLookup(address: string, family: number): typeof dnsLookup {
  return ((_hostname: string, lookupOptions: unknown, callback: unknown): void => {
    const cb = (typeof lookupOptions === 'function' ? lookupOptions : callback) as (
      err: NodeJS.ErrnoException | null,
      addr: string | LookupAddress[],
      fam?: number,
    ) => void;
    const all = typeof lookupOptions === 'object' && lookupOptions !== null ? (lookupOptions as { all?: boolean }).all === true : false;
    if (all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  }) as unknown as typeof dnsLookup;
}

/**
 * Build an AWS SDK v3 `requestHandler` that re-validates `endpoint`'s address
 * on EVERY request (a stored connection can be reconfigured; a name's DNS can
 * change between reads) and pins the actual connection to the exact address
 * just validated. A refusal THROWS `SafeFetchError` — the same failure mode
 * an unreachable/erroring transport already produces for SDK callers, so no
 * caller needs new error-handling to see it.
 *
 * A FRESH `NodeHttpHandler` (and Agent) is built for every call, scoped to
 * that call's own validated address — never a long-lived shared instance
 * whose agent could go on serving a LATER, differently-resolved request
 * (mirrors `safeFetch`'s own per-hop, non-keepAlive agent).
 */
export function guardedNodeHttpHandler(options: GuardedAwsHandlerOptions) {
  return {
    async handle(
      request: GuardedAwsRequestLike & Record<string, unknown>,
      handlerOptions?: Record<string, unknown>,
    ): Promise<unknown> {
      const { address, family } = await resolveAndValidate(endpointUrlFor(request), options);
      const isHttps = request.protocol === 'https:';
      const lookup = pinnedLookup(address, family);
      const agent = isHttps ? new HttpsAgent({ keepAlive: false, lookup }) : new HttpAgent({ keepAlive: false, lookup });
      const pinned = new NodeHttpHandler(isHttps ? { httpsAgent: agent } : { httpAgent: agent });
      return (pinned as unknown as { handle(req: unknown, opts?: unknown): Promise<unknown> }).handle(request, handlerOptions);
    },
    /** No mutable client config this wrapper exposes — every call already
     * builds its own correctly-scoped `NodeHttpHandler`. */
    updateHttpClientConfig(): void {},
    httpHandlerConfigs(): Record<string, never> {
      return {};
    },
  };
}

/**
 * specs/334-aws-endpoint-guard: the ONE guard configuration every AWS SDK v3
 * client construction in this monorepo shares (S4: exactly 10 sites —
 * `cloudwatch.plugin.ts` ×5, `wafv2.plugin.ts` ×2, `guardduty.plugin.ts` ×1,
 * `securityhub.plugin.ts` ×1, `aws-adapter.ts`'s STS factory ×1). AWS keeps
 * the strict `'public-only'` `AddressPolicy` tier (E1 — it is not one of the
 * self-hosted-infrastructure providers), composed with the SAME dev/CI
 * loopback carve-out every other read-time guard in this story applies —
 * `allowInsecureHttp` is `nodeEnv !== 'production'`, exactly
 * `FactoryDeps.remoteInsecureAllowed`'s existing definition, reused rather
 * than threading a second, differently-named flag through five plugin
 * configs and a `StsClientFactory`.
 */
export function awsEndpointGuard(allowInsecureHttp: boolean) {
  return guardedNodeHttpHandler({
    allowInsecureHttp,
    addressPolicy: 'public-only',
    classifyAddressOverride: allowInsecureHttp ? devExemptAddressPolicy(classifyAddress) : undefined,
    classifyHostnameOverride: allowInsecureHttp ? devExemptHostnamePolicy(classifyHostname) : undefined,
  });
}
