// provider-fetch-policy.ts — how core-api reaches an organization's OIDC provider.
//
// Every provider fetch (discovery, JWKS, the token exchange) goes through net-policy's
// `safeFetch`, whose address policy refuses loopback and private addresses. That is right in
// every deployed environment. On a laptop, though, the provider an organization signs in
// through is itself a local process (`http://localhost:<port>`), and `TENANT_IDP_ALLOW_INSECURE`
// alone only lifted the https requirement: the loopback refusal still made a local provider
// impossible to configure.
//
// So, exactly as the integrations path already does for a connection's verify call, the
// dev-only flag also composes net-policy's dev exemption (loopback, private, CGNAT and
// unique-local become reachable; cloud metadata and the rest never do). The flag is clamped to
// `false` whenever NODE_ENV=production, in AppConfigService, so no deployed environment can
// reach this widening.
import {
  classifyAddress,
  classifyHostname,
  devExemptAddressPolicy,
  devExemptHostnamePolicy,
  guardedFetch,
  SIZE_CAPS,
  type SafeFetchOptions,
} from '@landfall/net-policy';

export type ProviderFetchPolicy = Pick<
  SafeFetchOptions,
  'allowInsecureHttp' | 'classifyAddressOverride' | 'classifyHostnameOverride'
>;

/** The safeFetch options for a provider fetch under the (already production-clamped) flag. */
export function providerFetchPolicy(allowInsecureHttp: boolean): ProviderFetchPolicy {
  if (!allowInsecureHttp) return { allowInsecureHttp: false };
  return {
    allowInsecureHttp: true,
    classifyAddressOverride: devExemptAddressPolicy(classifyAddress),
    classifyHostnameOverride: devExemptHostnamePolicy(classifyHostname),
  };
}

/**
 * The `fetch` openid-client gets for an organization's provider: net-policy's `guardedFetch`
 * under the policy above. It carries the request body whatever its type: openid-client sends
 * the token request's form as `URLSearchParams`, not a string, and an adapter that passed only
 * string bodies sent the token endpoint an empty POST, so every code exchange was refused
 * (`invalid_request`) and no sign-in through an organization's provider could complete.
 */
export function providerFetch(allowInsecureHttp: boolean): typeof fetch {
  return guardedFetch({
    ...providerFetchPolicy(allowInsecureHttp),
    maxBytes: SIZE_CAPS.jwks,
    timeoutMs: 5_000,
  });
}
