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

/** Classify a parsed IPv4 address against the refused set. */
export function classifyIpv4(octets: number[]): IpVerdict {
  const [a, b] = octets as [number, number, number, number];

  if (a === 0) return refuse('unspecified'); // 0.0.0.0/8 — "this network"
  if (a === 127) return refuse('loopback'); // 127.0.0.0/8
  if (a === 10) return refuse('private'); // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return refuse('private'); // 172.16.0.0/12
  if (a === 192 && b === 168) return refuse('private'); // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return refuse('carrier-grade-nat'); // 100.64.0.0/10
  // 169.254.0.0/16 — link-local, and specifically 169.254.169.254, the cloud
  // instance metadata service. This is the single most valuable SSRF target in
  // any cloud-hosted product.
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

/** Classify a parsed IPv6 address, including every IPv4-mapped/compatible form. */
export function classifyIpv6(groups: number[]): IpVerdict {
  // ── IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) ──────────────
  // THIS IS THE CLASSIC BYPASS. `::ffff:169.254.169.254` and its equivalent
  // hex spelling `::ffff:a9fe:a9fe` are the metadata service, reachable by a
  // validator that only understands dotted quads. Both are handled by
  // re-classifying the embedded IPv4 address with the SAME v4 rules.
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
      return classifyIpv4(embedded);
    }
  }

  if (groups.every((g) => g === 0)) return refuse('unspecified'); // ::
  if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return refuse('loopback'); // ::1

  const first = groups[0]!;
  if ((first & 0xfe00) === 0xfc00) return refuse('unique-local'); // fc00::/7
  if ((first & 0xffc0) === 0xfe80) return refuse('link-local'); // fe80::/10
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
export function classifyAddress(address: string): IpVerdict {
  const trimmed = address.trim();
  if (!trimmed) return refuse('unparseable');

  const v4 = parseIpv4(trimmed);
  if (v4) return classifyIpv4(v4);

  const v6 = parseIpv6(trimmed);
  if (v6) return classifyIpv6(v6);

  return refuse('unparseable');
}

/** Convenience predicate over {@link classifyAddress}. */
export function isAddressAllowed(address: string): boolean {
  return classifyAddress(address).allowed;
}

/**
 * Hostname rules applied BEFORE resolution (contracts/auth-flows.md §6).
 * Refuses the internal-naming conventions that a resolver would happily turn
 * into a private address, and bare single-label names, which resolve through
 * the host's search domains and are therefore unpredictable.
 */
export function classifyHostname(hostname: string): IpVerdict {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return refuse('unparseable');

  // An address literal is classified as one, not as a name.
  const literal = parseIpv4(host) ?? parseIpv6(host);
  if (literal) return classifyAddress(host);

  if (host === 'localhost') return refuse('loopback');
  for (const suffix of ['.local', '.internal', '.localhost', '.home.arpa', '.intranet']) {
    if (host.endsWith(suffix)) return refuse('reserved');
  }
  // A bare single-label name resolves via the host's DNS search domains, so
  // what it points at depends on the machine rather than on the name. That is
  // not something a tenant-supplied URL may rely on.
  if (!host.includes('.')) return refuse('reserved');

  return ALLOWED;
}
