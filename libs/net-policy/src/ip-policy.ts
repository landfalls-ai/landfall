// ip-policy.ts — feature 043, task T019. Pure address classification.
//
// Everything an organization supplies as a URL is eventually resolved to an IP
// address that Landfall's own server connects to. That makes provider
// configuration a server-side-request-forgery surface by construction: the
// single most valuable target is `169.254.169.254`, the cloud instance metadata
// service, which on EC2 can yield the instance's IAM role credentials.
//
// This module is deliberately I/O-free. Classification is a total function of a
// string, so it can be tested exhaustively, offline, in milliseconds — which is
// what a control on a tenant-isolation boundary deserves.
//
// ── AddressPolicy (specs/106-url-ssrf-boundary, epic #331 senior design review
// finding E1, operator-resolved) ─────────────────────────────────────────────
// Extracted into @landfall/net-policy (from @landfall/tenant-idp) so a SECOND
// consumer — the integrations boundary — could reuse it, the review found that
// a single hardcoded ruleset refuses every documented, shipped private/internal
// hostname Prometheus/Loki/Grafana/remote-source connections actually use
// (`http://prometheus:9090`, `http://loki.internal:3100`, …). The operator's
// resolution is a per-provider-class POLICY, not a universal relaxation:
// providers where an org self-hosts telemetry infrastructure on their own
// private network get `'allow-private'`; providers whose URL is more
// attacker-reachable (a chat-relay URL, an arbitrary admin-typed endpoint) keep
// the default, strict `'public-only'`.
//
// `'allow-private'` widens EXACTLY three IPv4/IPv6 range classes (`private`,
// `carrier-grade-nat`, `unique-local`) and the hostname-level "private naming
// convention" refusals (`.internal`/`.local`/`.localhost`/`.home.arpa`/
// `.intranet` suffixes, and a bare single-label name) — because those are
// exactly the shapes a self-hosted org's own DNS/network legitimately uses.
// It does NOT widen anything else: `link-local` (169.254.0.0/16, which is
// where the cloud metadata service 169.254.169.254 lives) is refused under
// BOTH tiers, unconditionally — the one address class this module never
// widens for any provider, because there is no legitimate "my organization's
// own metadata service" use case, only an attacker's. `loopback` is likewise
// unaffected by this policy — its own, orthogonal dev/CI carve-out is
// `devExemptAddressPolicy`/`devExemptHostnamePolicy` in `./dev-exemption.ts`,
// which apply regardless of which tier is in force and never in production.
// Every other refusal reason (`reserved`, `multicast`, `unspecified`,
// `unparseable`) is unaffected by either tier — those ranges have no
// legitimate "our own private network" reading at all.
//
// Every function in this file defaults its `policy` parameter to
// `'public-only'`, so every call site written before this change (in
// particular every OIDC discovery/JWKS call in `@landfall/tenant-idp`, which
// must never accept a private address for any provider) keeps its exact,
// unchanged behavior with zero edits.

/** Why an address was refused. Reported to the audit log, never to the caller. */
export type IpRefusalReason =
  | 'loopback'
  | 'private'
  | 'carrier-grade-nat'
  | 'link-local'
  | 'unique-local'
  | 'multicast'
  | 'reserved'
  | 'unspecified'
  | 'unparseable';

export type IpVerdict = { allowed: true } | { allowed: false; reason: IpRefusalReason };

/**
 * `'public-only'` (default): the original, strict ruleset — every private/
 * internal/loopback/link-local/reserved range is refused. `'allow-private'`:
 * widens `private`/`carrier-grade-nat`/`unique-local` (address) and the
 * private-naming-convention `reserved` cases (hostname) to allowed, for
 * providers where an admin is naming infrastructure on their own private
 * network. See this file's header comment for the full rationale and for
 * what is deliberately NEVER widened by either tier.
 */
export type AddressPolicy = 'public-only' | 'allow-private';

const ALLOWED: IpVerdict = { allowed: true };

function refuse(reason: IpRefusalReason): IpVerdict {
  return { allowed: false, reason };
}

/**
 * Parse an IPv4 dotted quad. Deliberately STRICT: exactly four decimal octets,
 * no leading zeros, no octal, no hex, no fewer-than-four "short" forms.
 *
 * This strictness is the control, not pedantry. `inet_aton`-style parsers
 * accept `0177.0.0.1`, `0x7f.1`, and `2130706433` as `127.0.0.1`, and the
 * classic SSRF bypass is to supply one of those forms to a *lax* validator and
 * let a *lax* resolver expand it later. Anything this parser does not recognise
 * as a plain dotted quad is not treated as an IPv4 literal at all, and a
 * hostname that is not a literal must go through DNS — where the resolved
 * address is classified by this same function.
 */
export function parseIpv4(value: string): number[] | undefined {
  const parts = value.split('.');
  if (parts.length !== 4) return undefined;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    if (part.length > 1 && part.startsWith('0')) return undefined; // no octal ambiguity
    const n = Number(part);
    if (n > 255) return undefined;
    octets.push(n);
  }
  return octets;
}

/** Classify a parsed IPv4 address against the refused set. `policy` widens
 * exactly `private`/`carrier-grade-nat` under `'allow-private'` — see this
 * file's header comment (AddressPolicy). */
export function classifyIpv4(octets: number[], policy: AddressPolicy = 'public-only'): IpVerdict {
  const [a, b] = octets as [number, number, number, number];
  const allowPrivate = policy === 'allow-private';

  if (a === 0) return refuse('unspecified'); // 0.0.0.0/8 — "this network"
  if (a === 127) return refuse('loopback'); // 127.0.0.0/8 — NEVER widened here; see dev-exemption.ts
  if (a === 10) return allowPrivate ? ALLOWED : refuse('private'); // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return allowPrivate ? ALLOWED : refuse('private'); // 172.16.0.0/12
  if (a === 192 && b === 168) return allowPrivate ? ALLOWED : refuse('private'); // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return allowPrivate ? ALLOWED : refuse('carrier-grade-nat'); // 100.64.0.0/10
  // 169.254.0.0/16 — link-local, and specifically 169.254.169.254, the cloud
  // instance metadata service. This is the single most valuable SSRF target in
  // any cloud-hosted product, and the ONE class this module never widens for
  // any `AddressPolicy` tier or provider (E1, operator-resolved) — there is no
  // legitimate "our own metadata service" reading, only an attacker's.
  if (a === 169 && b === 254) return refuse('link-local');
  if (a === 192 && b === 0) return refuse('reserved'); // 192.0.0.0/24 + 192.0.2.0/24
  if (a === 192 && b === 88) return refuse('reserved'); // 192.88.99.0/24 (6to4 relay)
  if (a === 198 && (b === 18 || b === 19)) return refuse('reserved'); // benchmarking
  if (a === 198 && b === 51) return refuse('reserved'); // TEST-NET-2
  if (a === 203 && b === 0) return refuse('reserved'); // TEST-NET-3
  if (a >= 224 && a <= 239) return refuse('multicast'); // 224.0.0.0/4
  if (a >= 240) return refuse('reserved'); // 240.0.0.0/4 + 255.255.255.255

  return ALLOWED;
}

/**
 * Parse an IPv6 literal into its 8 groups, expanding `::` and the
 * IPv4-mapped/embedded trailing-dotted-quad form.
 */
export function parseIpv6(value: string): number[] | undefined {
  let text = value.trim();
  // A bracketed literal, as it appears in a URL authority.
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  // Strip a zone index (`%eth0`) — it does not affect classification.
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  if (!text.includes(':')) return undefined;

  // Trailing dotted quad: `::ffff:169.254.169.254`, `::127.0.0.1`, and so on.
  let tail: number[] | undefined;
  const lastColon = text.lastIndexOf(':');
  const trailing = text.slice(lastColon + 1);
  if (trailing.includes('.')) {
    const quad = parseIpv4(trailing);
    if (!quad) return undefined;
    tail = [(quad[0] << 8) | quad[1], (quad[2] << 8) | quad[3]];
    text = text.slice(0, lastColon + 1) + '0:0';
  }

  const doubleColon = text.indexOf('::');
  let groups: number[];
  if (doubleColon !== -1) {
    if (text.indexOf('::', doubleColon + 1) !== -1) return undefined; // only one `::`
    const head = text.slice(0, doubleColon);
    const rest = text.slice(doubleColon + 2);
    const headGroups = head ? head.split(':') : [];
    const restGroups = rest ? rest.split(':') : [];
    const missing = 8 - headGroups.length - restGroups.length;
    if (missing < 0) return undefined;
    groups = [...headGroups, ...Array<string>(missing).fill('0'), ...restGroups].map(hexGroup);
  } else {
    const parts = text.split(':');
    if (parts.length !== 8) return undefined;
    groups = parts.map(hexGroup);
  }
  if (groups.some((g) => Number.isNaN(g))) return undefined;

  if (tail) {
    groups[6] = tail[0]!;
    groups[7] = tail[1]!;
  }
  return groups;
}

function hexGroup(part: string): number {
  if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return Number.NaN;
  return parseInt(part, 16);
}

/** Classify a parsed IPv6 address, including every IPv4-mapped/compatible form.
 * `policy` widens exactly `unique-local` (v6's analog of v4 `private`) under
 * `'allow-private'`, and is threaded through to `classifyIpv4` for an embedded
 * v4 address — see this file's header comment (AddressPolicy). */
export function classifyIpv6(groups: number[], policy: AddressPolicy = 'public-only'): IpVerdict {
  // ── IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) ──────────────
  // THIS IS THE CLASSIC BYPASS. `::ffff:169.254.169.254` and its equivalent
  // hex spelling `::ffff:a9fe:a9fe` are the metadata service, reachable by a
  // validator that only understands dotted quads. Both are handled by
  // re-classifying the embedded IPv4 address with the SAME v4 rules (and the
  // same `policy`).
  const isFirst80Zero = groups.slice(0, 5).every((g) => g === 0);
  if (isFirst80Zero && (groups[5] === 0xffff || groups[5] === 0)) {
    const embedded = [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
    // `::` (all zeros) and `::1` are handled below; everything else is an
    // embedded v4 address and gets the v4 verdict.
    if (!(groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1))) {
      return classifyIpv4(embedded, policy);
    }
  }

  if (groups.every((g) => g === 0)) return refuse('unspecified'); // ::
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return refuse('loopback'); // ::1 — never widened here

  const first = groups[0]!;
  if ((first & 0xfe00) === 0xfc00) return policy === 'allow-private' ? ALLOWED : refuse('unique-local'); // fc00::/7
  // fe80::/10, link-local — never widened for any tier (see classifyIpv4's identical rule).
  if ((first & 0xffc0) === 0xfe80) return refuse('link-local');
  if ((first & 0xff00) === 0xff00) return refuse('multicast'); // ff00::/8
  if (first === 0x0064 && groups[1] === 0xff9b) return refuse('reserved'); // 64:ff9b::/96 NAT64
  if (first === 0x2001 && (groups[1]! & 0xff00) === 0x0000) return refuse('reserved'); // 2001::/23
  if (first === 0x2002) return refuse('reserved'); // 6to4
  if (first === 0x0100 && groups[1] === 0) return refuse('reserved'); // 100::/64 discard

  return ALLOWED;
}

/**
 * Classify any address literal — v4, v6, or an IPv4-mapped-IPv6 form.
 *
 * An input this cannot parse is REFUSED, not allowed. "I do not understand
 * this" and "this is safe" must never be the same answer on a security
 * boundary.
 */
export function classifyAddress(address: string, policy: AddressPolicy = 'public-only'): IpVerdict {
  const trimmed = address.trim();
  if (!trimmed) return refuse('unparseable');

  const v4 = parseIpv4(trimmed);
  if (v4) return classifyIpv4(v4, policy);

  const v6 = parseIpv6(trimmed);
  if (v6) return classifyIpv6(v6, policy);

  return refuse('unparseable');
}

/** Convenience predicate over {@link classifyAddress}. */
export function isAddressAllowed(address: string, policy: AddressPolicy = 'public-only'): boolean {
  return classifyAddress(address, policy).allowed;
}

/**
 * Hostname rules applied BEFORE resolution (contracts/auth-flows.md §6).
 * Refuses the internal-naming conventions that a resolver would happily turn
 * into a private address, and bare single-label names, which resolve through
 * the host's search domains and are therefore unpredictable.
 */
export function classifyHostname(hostname: string, policy: AddressPolicy = 'public-only'): IpVerdict {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return refuse('unparseable');

  // An address literal is classified as one, not as a name.
  const literal = parseIpv4(host) ?? parseIpv6(host);
  if (literal) return classifyAddress(host, policy);

  if (host === 'localhost') return refuse('loopback'); // never widened here; see dev-exemption.ts
  // `.internal`/`.local`/`.localhost`/`.home.arpa`/`.intranet` and a bare
  // single-label name are exactly the private-DNS naming conventions a
  // self-hosted org's own Prometheus/Loki/Grafana/remote-source uses (E1) —
  // widened to allowed under `'allow-private'`, still refused otherwise.
  for (const suffix of ['.local', '.internal', '.localhost', '.home.arpa', '.intranet']) {
    if (host.endsWith(suffix)) return policy === 'allow-private' ? ALLOWED : refuse('reserved');
  }
  // A bare single-label name resolves via the host's DNS search domains, so
  // what it points at depends on the machine rather than on the name. That is
  // not something a tenant-supplied URL may rely on under the strict policy —
  // but IS exactly the shape `http://prometheus:9090`'s hostname takes for a
  // self-hosted provider under `'allow-private'`.
  if (!host.includes('.')) return policy === 'allow-private' ? ALLOWED : refuse('reserved');

  return ALLOWED;
}
