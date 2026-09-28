// @landfall/net-policy — the pure security core of the tenant-supplied-URL
// SSRF boundary, extracted from @landfall/tenant-idp (specs/106-url-ssrf-
// boundary, FR-007/SC-005) so the integrations boundary (a second consumer)
// could reuse it without a copy. Everything here is either a total function
// of its inputs (address/hostname classification) or a thin, injectable
// transport whose policy decisions are all made by those functions
// (`safe-fetch`).

export {
  classifyAddress,
  classifyHostname,
  classifyIpv4,
  classifyIpv6,
  isAddressAllowed,
  parseIpv4,
  parseIpv6,
} from './ip-policy';
export type { AddressPolicy, IpVerdict, IpRefusalReason } from './ip-policy';

export { addressInCidrs, isValidCidr, parseCidr } from './cidr';

export { devExemptAddressPolicy, devExemptHostnamePolicy } from './dev-exemption';

export { guardedFetch } from './guarded-fetch';
export type { GuardedFetchOptions } from './guarded-fetch';

export { awsEndpointGuard, guardedNodeHttpHandler } from './guarded-node-http-handler';
export type { GuardedAwsHandlerOptions, GuardedAwsRequestLike } from './guarded-node-http-handler';

export {
  safeFetch,
  safeFetchJson,
  resolveAndValidate,
  isPlainHttpPrivateAddress,
  PLAIN_HTTP_PRIVATE_HINT,
  SafeFetchError,
  DEFAULTS,
  SIZE_CAPS,
} from './safe-fetch';
export type { SafeFetchOptions, SafeFetchResult, FetchRefusalReason } from './safe-fetch';
