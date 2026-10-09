// cidr.ts — CIDR range membership for the plain-http-to-private opt-in.
//
// A deployment that lets one of its OWN organizations read a self-hosted
// Prometheus/Loki/Grafana over plain http names the exact ranges that traffic
// may reach (`INTEGRATIONS_PRIVATE_HTTP_CIDRS`). This is the membership test
// `resolveAndValidate` applies to every resolved address on every hop.
//
// Like ip-policy.ts it is a total, I/O-free function of strings. An unparseable
// CIDR matches nothing (fail closed), never everything. Membership here never
// widens an address class: safe-fetch applies it ON TOP of the private /
// unique-local requirement, so listing 127.0.0.0/8 or 169.254.0.0/16 permits
// nothing.

import { parseIpv4, parseIpv6 } from './ip-policy';

interface ParsedCidr {
  family: 4 | 6;
  network: bigint;
  prefix: number;
}

function v4ToBig(octets: number[]): bigint {
  return octets.reduce((acc, o) => (acc << 8n) | BigInt(o), 0n);
}

function v6ToBig(groups: number[]): bigint {
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
}

/** An address as (family, integer). An IPv4-mapped IPv6 address (::ffff:a.b.c.d)
 * is treated as the IPv4 address it names, so a v4 CIDR covers both spellings. */
function toFamilyValue(address: string): { family: 4 | 6; value: bigint } | undefined {
  const text = address.trim().replace(/^\[|\]$/g, '');
  const v4 = parseIpv4(text);
  if (v4) return { family: 4, value: v4ToBig(v4) };
  const v6 = parseIpv6(text);
  if (!v6) return undefined;
  if (v6.slice(0, 5).every((g) => g === 0) && v6[5] === 0xffff) {
    return { family: 4, value: (BigInt(v6[6]!) << 16n) | BigInt(v6[7]!) };
  }
  return { family: 6, value: v6ToBig(v6) };
}

/** Parse `a.b.c.d/n` or `v6::/n`. Returns undefined for anything else. */
export function parseCidr(text: string): ParsedCidr | undefined {
  const trimmed = text.trim();
  const slash = trimmed.lastIndexOf('/');
  if (slash <= 0) return undefined;
  const prefixText = trimmed.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixText)) return undefined;
  const prefix = Number(prefixText);
  const addr = toFamilyValue(trimmed.slice(0, slash));
  if (!addr) return undefined;
  // A v4-mapped v6 spelling of a network is not accepted as a CIDR: ambiguous prefix.
  const width = addr.family === 4 ? 32 : 128;
  if (addr.family === 4 && trimmed.slice(0, slash).includes(':')) return undefined;
  if (prefix > width) return undefined;
  const mask = prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << BigInt(width - prefix);
  return { family: addr.family, network: addr.value & mask, prefix };
}

/** Whether `cidr` is a CIDR this module understands. */
export function isValidCidr(cidr: string): boolean {
  return parseCidr(cidr) !== undefined;
}

/** True when `address` falls inside at least one of `cidrs`. Empty list => false. */
export function addressInCidrs(address: string, cidrs: readonly string[]): boolean {
  const addr = toFamilyValue(address);
  if (!addr) return false;
  const width = addr.family === 4 ? 32 : 128;
  for (const text of cidrs) {
    const cidr = parseCidr(text);
    if (!cidr || cidr.family !== addr.family) continue;
    const mask = cidr.prefix === 0 ? 0n : ((1n << BigInt(cidr.prefix)) - 1n) << BigInt(width - cidr.prefix);
    if ((addr.value & mask) === cidr.network) return true;
  }
  return false;
}
