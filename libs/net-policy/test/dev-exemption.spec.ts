// dev-exemption.spec.ts — specs/106-url-ssrf-boundary, research.md R6 (T028).
import { classifyAddress, classifyHostname } from '../src/ip-policy';
import { devExemptAddressPolicy, devExemptHostnamePolicy } from '../src/dev-exemption';

describe('devExemptAddressPolicy', () => {
  const wrapped = devExemptAddressPolicy(classifyAddress);

  it.each(['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fc00::1'])(
    'allows %s under the wrapper',
    (address) => {
      expect(wrapped(address).allowed).toBe(true);
    },
  );

  it('still refuses link-local / cloud metadata — the ONE class never widened', () => {
    expect(wrapped('169.254.169.254').allowed).toBe(false);
    expect(wrapped('169.254.1.1').allowed).toBe(false);
    expect(wrapped('fe80::1').allowed).toBe(false);
  });

  it.each([
    ['224.0.0.1', 'multicast'],
    ['0.0.0.0', 'unspecified'],
    ['240.0.0.1', 'reserved'],
    ['not-an-ip', 'unparseable'],
  ])('still refuses %s (%s) — not in the widened set', (address) => {
    expect(wrapped(address).allowed).toBe(false);
  });

  it('agrees byte-for-byte with the unwrapped classifier on a public address', () => {
    expect(wrapped('8.8.8.8')).toEqual(classifyAddress('8.8.8.8'));
    expect(wrapped('2606:4700:4700::1111')).toEqual(classifyAddress('2606:4700:4700::1111'));
  });

  it('composes with the allow-private tier without double-widening anything new', () => {
    const tiered = devExemptAddressPolicy((a, p) => classifyAddress(a, p));
    // Under 'allow-private' these are already ALLOWED by the tier itself.
    expect(tiered('10.0.0.1', 'allow-private').allowed).toBe(true);
    // link-local stays refused even under allow-private + the dev wrapper.
    expect(tiered('169.254.169.254', 'allow-private').allowed).toBe(false);
  });
});

describe('devExemptHostnamePolicy', () => {
  const wrapped = devExemptHostnamePolicy(classifyHostname);

  it('allows localhost (loopback) under the wrapper', () => {
    expect(wrapped('localhost').allowed).toBe(true);
  });

  it('allows a private-address literal in the hostname position', () => {
    expect(wrapped('10.0.0.1').allowed).toBe(true);
  });

  it('still refuses the private-naming-convention "reserved" cases — not in the widened set', () => {
    expect(wrapped('db.internal').allowed).toBe(false);
    expect(wrapped('printer.local').allowed).toBe(false);
    expect(wrapped('metadata').allowed).toBe(false);
  });

  it('still refuses a link-local literal', () => {
    expect(wrapped('169.254.169.254').allowed).toBe(false);
  });

  it('agrees byte-for-byte with the unwrapped classifier on a public hostname', () => {
    expect(wrapped('login.microsoftonline.com')).toEqual(classifyHostname('login.microsoftonline.com'));
  });
});
