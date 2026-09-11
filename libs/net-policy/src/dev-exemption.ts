// dev-exemption.ts — specs/106-url-ssrf-boundary, research.md R6 (task T028).
//
// A hostile-server test, and the local/CI integration suites that stand up a
// real stub server (`startDatadogStub()`/`startCoralogixStub()` in
// `apps/core-api/test/integration/signals.integration-spec.ts`), hand callers
// a real `http://127.0.0.1:<port>` URL. The real, unwrapped classifiers refuse
// that address correctly — it IS loopback — which would make the address-
// policy check reject the very stub the test stood up. Rather than weaken the
// policy itself with a config flag that could reach a deployed environment,
// these wrappers widen ONLY what a dev/CI process legitimately needs, and only
// when explicitly composed in by the caller (never automatically).
//
// ── What is widened, and — just as importantly — what is NOT ───────────────
// `loopback` / `private` / `carrier-grade-nat` / `unique-local` become allowed.
// `link-local` is DELIBERATELY EXCLUDED, even though an earlier draft of this
// wrapper (pre-dating epic #331's finding E1) widened it too: 169.254.0.0/16 is
// where the cloud instance metadata service lives, and no dev/CI stub server
// has any legitimate reason to bind there — 127.0.0.1 covers every real case.
// E1's operator resolution is explicit that cloud metadata stays refused under
// EVERY tier and EVERY exemption, with no carve-out, so this wrapper matches
// that rather than the original, broader draft. `reserved` / `multicast` /
// `unspecified` / `unparseable` are likewise never widened — none of those has
// a "this is just my test server" reading.
import { classifyAddress, classifyHostname, type AddressPolicy, type IpRefusalReason, type IpVerdict } from './ip-policy';

const DEV_EXEMPT_REASONS: ReadonlySet<IpRefusalReason> = new Set<IpRefusalReason>([
  'loopback',
  'private',
  'carrier-grade-nat',
  'unique-local',
]);

const ALLOWED: IpVerdict = { allowed: true };

/**
 * Wraps {@link classifyAddress} (or a test's own classifier) so a dev/CI-only
 * caller may additionally reach loopback/private/CGNAT/unique-local — see this
 * file's header for exactly what stays refused regardless.
 */
export function devExemptAddressPolicy(real: typeof classifyAddress): typeof classifyAddress {
  return (address: string, policy?: AddressPolicy): IpVerdict => {
    const verdict = real(address, policy);
    if (verdict.allowed) return verdict;
    return DEV_EXEMPT_REASONS.has(verdict.reason) ? ALLOWED : verdict;
  };
}

/** {@link devExemptAddressPolicy}, for the pre-resolution hostname rules. */
export function devExemptHostnamePolicy(real: typeof classifyHostname): typeof classifyHostname {
  return (hostname: string, policy?: AddressPolicy): IpVerdict => {
    const verdict = real(hostname, policy);
    if (verdict.allowed) return verdict;
    return DEV_EXEMPT_REASONS.has(verdict.reason) ? ALLOWED : verdict;
  };
}
