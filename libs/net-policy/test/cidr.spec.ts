import { addressInCidrs, isValidCidr, parseCidr } from '../src/cidr';

describe('parseCidr / isValidCidr', () => {
  it.each(['10.0.0.0/8', '10.0.1.60/32', '0.0.0.0/0', 'fd00::/8', '::/0', '2001:db8::/32'])('accepts %s', (c) => {
    expect(isValidCidr(c)).toBe(true);
  });

  it.each(['', '10.0.0.0', '10.0.0.0/33', 'fd00::/129', '10.0.0/8', '010.0.0.0/8', 'not/8', '/8', '10.0.0.0/-1', '::ffff:10.0.0.0/104'])(
    'rejects %j',
    (c) => {
      expect(isValidCidr(c)).toBe(false);
    },
  );

  it('masks host bits', () => {
    expect(parseCidr('10.0.1.60/24')).toEqual(parseCidr('10.0.1.0/24'));
  });
});

describe('addressInCidrs', () => {
  it('matches v4 addresses inside a range and not outside', () => {
    expect(addressInCidrs('10.0.1.60', ['10.0.1.0/24'])).toBe(true);
    expect(addressInCidrs('10.0.2.60', ['10.0.1.0/24'])).toBe(false);
    expect(addressInCidrs('10.0.1.60', ['10.0.1.60/32'])).toBe(true);
    expect(addressInCidrs('10.0.1.61', ['10.0.1.60/32'])).toBe(false);
  });

  it('treats an IPv4-mapped IPv6 address as the IPv4 address it names', () => {
    expect(addressInCidrs('::ffff:10.0.1.60', ['10.0.0.0/8'])).toBe(true);
    expect(addressInCidrs('::ffff:a00:13c', ['10.0.1.60/32'])).toBe(true);
  });

  it('matches v6 addresses and never crosses families', () => {
    expect(addressInCidrs('fd00::60', ['fd00::/8'])).toBe(true);
    expect(addressInCidrs('fe80::1', ['fd00::/8'])).toBe(false);
    expect(addressInCidrs('10.0.0.1', ['::/0'])).toBe(false);
  });

  it('fails closed: empty list, unparseable address, and unparseable CIDRs all match nothing', () => {
    expect(addressInCidrs('10.0.0.1', [])).toBe(false);
    expect(addressInCidrs('not-an-ip', ['0.0.0.0/0'])).toBe(false);
    expect(addressInCidrs('10.0.0.1', ['garbage', '10.0.0.0'])).toBe(false);
  });
});
