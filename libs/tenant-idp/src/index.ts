// @landfall/tenant-idp — the PURE security core of feature 043.
//
// No NestJS, no Prisma, no persistent state. Everything here is either a total
// function of its inputs (address classification, key-set policy, discovery
// parsing, domain normalisation, `returnTo` validation) or a thin, injectable
// transport whose policy decisions are all made by those functions
// (`safe-fetch`).
//
// That separation is deliberate and it is the reason this library exists rather
// than the code living in `apps/core-api`: these are the functions the
// adversarial batteries hammer, and they must be testable exhaustively,
// offline, in milliseconds. A control you can only exercise by standing up a
// database and a container is a control that gets tested once.

export {
  classifyAddress,
  classifyHostname,
  classifyIpv4,
  classifyIpv6,
  isAddressAllowed,
  parseIpv4,
  parseIpv6,
} from './ip-policy';
export type { IpVerdict, IpRefusalReason } from './ip-policy';

export {
  validateJwks,
  rsaModulusBits,
  ACCEPTED_ALGS,
  MIN_RSA_BITS,
  MAX_JWKS_KEYS,
} from './jwks-policy';
export type { JwksVerdict, JwksRefusalReason, AcceptedAlg } from './jwks-policy';

export { validateDiscovery, discoveryUrlFor } from './discovery';
export type { DiscoveredMetadata, DiscoveryVerdict, DiscoveryRefusalReason } from './discovery';

export {
  safeFetch,
  safeFetchJson,
  resolveAndValidate,
  SafeFetchError,
  DEFAULTS,
  SIZE_CAPS,
} from './safe-fetch';
export type { SafeFetchOptions, SafeFetchResult, FetchRefusalReason } from './safe-fetch';

export {
  normalizeDomain,
  domainOfEmail,
  verificationRecordName,
  verificationRecordValue,
  txtRecordsProve,
  VERIFICATION_LABEL,
  VERIFICATION_PREFIX,
} from './domain-claim';
export type { DomainVerdict, DomainRefusalReason } from './domain-claim';

export { safeReturnTo, safeCliPort, DEFAULT_RETURN_TO } from './return-to';
