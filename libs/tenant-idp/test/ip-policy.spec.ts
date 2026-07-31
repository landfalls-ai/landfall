// Feature 043, task T020 — exhaustive table-driven tests for the address
// classifier, including EVERY IPv4-mapped-IPv6 form of the forbidden ranges.
//
// The cases below are not hypothetical. `169.254.169.254` is the cloud instance
// metadata service; on EC2 it hands out the instance's IAM role credentials.
// Every row spelling it differently is a real, published SSRF bypass.

import {
  classifyAddress,
  classifyHostname,
  isAddressAllowed,
  parseIpv4,
  parseIpv6,
} from '../src/ip-policy';

describe('classifyAddress — IPv4', () => {
  const refused: Array<[string, string]> = [
    ['127.0.0.1', 'loopback'],
    ['127.1.2.3', 'loopback'],
    ['10.0.0.1', 'private'],
    ['10.255.255.255', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.254', 'private'],
    ['192.168.1.1', 'private'],
    ['100.64.0.1', 'carrier-grade-nat'],
    ['100.127.255.255', 'carrier-grade-nat'],
    ['169.254.1.1', 'link-local'],
    ['169.254.169.254', 'link-local'], // ← THE cloud metadata service
    ['0.0.0.0', 'unspecified'],
    ['224.0.0.1', 'multicast'],
    ['239.255.255.255', 'multicast'],
    ['240.0.0.1', 'reserved'],
    ['255.255.255.255', 'reserved'],
    ['192.0.2.1', 'reserved'],
    ['198.18.0.1', 'reserved'],
    ['198.51.100.1', 'reserved'],
    ['203.0.113.1', 'reserved'],
  ];

  it.each(refused)('refuses %s as %s', (address, reason) => {
    const verdict = classifyAddress(address);
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.reason).toBe(reason);
  });

  it.each([
    ['8.8.8.8'],
    ['1.1.1.1'],
    ['13.107.42.14'],
    ['172.15.255.255'], // just BELOW the private 172.16/12 range
    ['172.32.0.1'], // just ABOVE it
    ['100.63.255.255'], // just below CGNAT
    ['100.128.0.1'], // just above CGNAT
    ['169.253.255.255'], // just below link-local
    ['169.255.0.1'], // just above link-local
    ['223.255.255.255'], // just below multicast
  ])('allows the public address %s', (address) => {
    expect(isAddressAllowed(address)).toBe(true);
  });
});

describe('classifyAddress — the integer/octal/hex spellings of 169.254.169.254', () => {
  // These are the classic bypasses. The parser is deliberately strict, so each
  // is NOT recognised as an IPv4 literal — and an unrecognised input is
  // REFUSED, never allowed. "I do not understand this" and "this is safe" must
  // never be the same answer on a security boundary.
  it.each([
    ['2852039166'], // decimal
    ['0251.0376.0251.0376'], // octal
    ['0xA9.0xFE.0xA9.0xFE'], // hex
    ['0xA9FEA9FE'], // hex, single value
    ['169.254.43518'], // 3-part short form
    ['169.16689150'], // 2-part short form
    ['0177.0.0.1'], // octal loopback
  ])('refuses the alternative spelling %s', (address) => {
    const verdict = classifyAddress(address);
    expect(verdict.allowed).toBe(false);
  });

  it('refuses a dotted quad with a leading zero, which invites octal ambiguity', () => {
    expect(isAddressAllowed('010.0.0.1')).toBe(false);
    expect(parseIpv4('010.0.0.1')).toBeUndefined();
  });
});

describe('classifyAddress — IPv6, including every IPv4-mapped form', () => {
  const refused: Array<[string, string]> = [
    ['::1', 'loopback'],
    ['::', 'unspecified'],
    ['fe80::1', 'link-local'],
    ['fe80::abcd:1234', 'link-local'],
    ['febf::1', 'link-local'], // top of fe80::/10
    ['fc00::1', 'unique-local'],
    ['fd00::1', 'unique-local'],
    ['fdff:ffff::1', 'unique-local'],
    ['ff02::1', 'multicast'],
    ['2002::1', 'reserved'], // 6to4
    ['64:ff9b::1', 'reserved'], // NAT64
    ['100::1', 'reserved'], // discard-only
  ];
  it.each(refused)('refuses %s as %s', (address, reason) => {
    const verdict = classifyAddress(address);
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.reason).toBe(reason);
  });

  // ── THE BYPASS FAMILY ───────────────────────────────────────────────────
  // An IPv4-mapped IPv6 address embeds a v4 address in the low 32 bits. A
  // validator that understands only dotted quads waves these straight through.
  const mapped: Array<[string, string]> = [
    ['::ffff:169.254.169.254', 'link-local'], // dotted-quad spelling
    ['::ffff:a9fe:a9fe', 'link-local'], // hex spelling of the SAME address
    ['::ffff:127.0.0.1', 'loopback'],
    ['::ffff:7f00:1', 'loopback'],
    ['::ffff:10.0.0.1', 'private'],
    ['::ffff:0a00:1', 'private'],
    ['::ffff:192.168.1.1', 'private'],
    ['::ffff:c0a8:101', 'private'],
    ['::ffff:172.16.0.1', 'private'],
    ['::ffff:100.64.0.1', 'carrier-grade-nat'],
    ['::127.0.0.1', 'loopback'], // IPv4-COMPATIBLE (deprecated, still parsed)
    ['::169.254.169.254', 'link-local'],
    ['[::ffff:169.254.169.254]', 'link-local'], // bracketed, as in a URL
    ['::ffff:169.254.169.254%eth0', 'link-local'], // with a zone index
  ];
  it.each(mapped)('refuses the IPv4-mapped form %s as %s', (address, reason) => {
    const verdict = classifyAddress(address);
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.reason).toBe(reason);
  });

  it('allows a public IPv6 address', () => {
    expect(isAddressAllowed('2606:4700:4700::1111')).toBe(true);
    expect(isAddressAllowed('::ffff:8.8.8.8')).toBe(true);
  });

  it('refuses a malformed IPv6 literal rather than allowing it', () => {
    for (const bad of ['::ffff::1', 'gggg::1', '1:2:3:4:5:6:7', '::ffff:999.1.1.1']) {
      expect(isAddressAllowed(bad)).toBe(false);
    }
  });
});

describe('parseIpv6', () => {
  it('expands :: correctly', () => {
    expect(parseIpv6('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIpv6('2001:db8::1')).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
  });
  it('rejects two :: groups', () => {
    expect(parseIpv6('1::2::3')).toBeUndefined();
  });
});

describe('classifyHostname', () => {
  it.each([
    ['localhost', 'loopback'],
    ['db.internal', 'reserved'],
    ['printer.local', 'reserved'],
    ['api.localhost', 'reserved'],
    ['metadata', 'reserved'], // bare single label — resolves via search domains
  ])('refuses %s as %s', (host, reason) => {
    const verdict = classifyHostname(host);
    expect(verdict.allowed).toBe(false);
    expect(verdict.allowed === false && verdict.reason).toBe(reason);
  });

  it('classifies an address literal in the hostname position as an address', () => {
    expect(classifyHostname('169.254.169.254').allowed).toBe(false);
    expect(classifyHostname('[::1]').allowed).toBe(false);
  });

  it('allows an ordinary public hostname, with or without a trailing dot', () => {
    expect(classifyHostname('login.microsoftonline.com').allowed).toBe(true);
    expect(classifyHostname('accounts.google.com.').allowed).toBe(true);
    expect(classifyHostname('ACME.OKTA.COM').allowed).toBe(true);
  });
});
