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
