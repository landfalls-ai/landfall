// cert-url.spec.ts (T013) — the SigningCertURL allow-list.
//
// Each rejection below is a named row of contracts/sns-ingest.md §3's table, and
// each one is a REAL bypass of a plausible-but-wrong implementation. Together
// they are the difference between "we verify a signature" and "we verify a
// signature made by AWS".
import { buildCertHostPattern, validateAwsSnsUrl } from '../src/cert-url';

const REGION = 'us-east-1';
const ok = (raw: string) => validateAwsSnsUrl(raw, REGION, true);

describe('validateAwsSnsUrl — the valid case', () => {
  it('accepts the real AWS signing-cert URL shape', () => {
    const result = ok(
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc123.pem',
    );
    expect(result.ok).toBe(true);
  });

  it('accepts a nested path as long as it ends in .pem', () => {
    expect(ok('https://sns.us-east-1.amazonaws.com/a/b/c.pem').ok).toBe(true);
  });
});

describe('validateAwsSnsUrl — the seven rejection shapes (§3)', () => {
  it('1. suffix-appended host — defeats an UNANCHORED regex', () => {
    const result = ok('https://sns.us-east-1.amazonaws.com.evil.tld/x.pem');
    expect(result).toEqual({ ok: false, reason: 'host_not_allowed' });
  });

  it('2. host in the query string — defeats includes()', () => {
    const result = ok('https://evil.tld/?u=sns.us-east-1.amazonaws.com');
    expect(result.ok).toBe(false);
  });

  it('3. embedded credentials — defeats naive host extraction', () => {
    const result = ok('https://user:pass@evil.tld/x.pem');
    expect(result).toEqual({ ok: false, reason: 'embedded_credentials' });
  });

  it('3b. userinfo that LOOKS like the allowed host is still rejected', () => {
    const result = ok('https://sns.us-east-1.amazonaws.com@evil.tld/x.pem');
    expect(result.ok).toBe(false);
  });

  it('4. http:// — plaintext is MITM-able', () => {
    const result = ok('http://sns.us-east-1.amazonaws.com/x.pem');
    expect(result).toEqual({ ok: false, reason: 'not_https' });
  });

  it('5. wrong region — a real AWS host, but not ours', () => {
    const result = ok('https://sns.eu-west-1.amazonaws.com/x.pem');
    expect(result).toEqual({ ok: false, reason: 'host_not_allowed' });
  });

  it('6. the .com.cn China partition — sns-validator DEFAULT-ALLOWS this', () => {
    const result = ok('https://sns.us-east-1.amazonaws.com.cn/x.pem');
    expect(result).toEqual({ ok: false, reason: 'host_not_allowed' });
  });

  it('7. a non-.pem path', () => {
    const result = ok('https://sns.us-east-1.amazonaws.com/evil.txt');
    expect(result).toEqual({ ok: false, reason: 'not_pem' });
  });
});

describe('validateAwsSnsUrl — further hostile shapes', () => {
  it('rejects a `.pem` that only appears in the query string', () => {
    expect(ok('https://sns.us-east-1.amazonaws.com/evil?x=.pem').ok).toBe(false);
  });

  it('rejects a subdomain of the allowed host', () => {
    expect(ok('https://evil.sns.us-east-1.amazonaws.com/x.pem').ok).toBe(false);
  });

  it('rejects a host that merely PREFIXES the allowed one', () => {
    expect(ok('https://sns.us-east-1.amazonaws.co/x.pem').ok).toBe(false);
  });

  it('rejects a completely unparseable value', () => {
    expect(ok('not a url at all')).toEqual({ ok: false, reason: 'unparseable' });
  });

  it('rejects non-http(s) schemes outright (file:, data:, gopher:)', () => {
    expect(ok('file:///etc/passwd.pem').ok).toBe(false);
    expect(ok('data:text/plain,hello.pem').ok).toBe(false);
  });
});

describe('buildCertHostPattern — anchoring and region escaping', () => {
  it('is anchored at BOTH ends', () => {
    const pattern = buildCertHostPattern(REGION);
    expect(pattern.test('sns.us-east-1.amazonaws.com')).toBe(true);
    expect(pattern.test('sns.us-east-1.amazonaws.com.evil.tld')).toBe(false);
    expect(pattern.test('evil.sns.us-east-1.amazonaws.com')).toBe(false);
  });

  it('escapes the region so a hostile config value cannot become a wildcard', () => {
    const pattern = buildCertHostPattern('.*');
    expect(pattern.test('sns.anything.amazonaws.com')).toBe(false);
    expect(pattern.test('sns..*.amazonaws.com')).toBe(true);
  });
});

describe('validateAwsSnsUrl — SubscribeURL mode (§8)', () => {
  it('applies the same anchored host check, but does not require .pem', () => {
    const url =
      'https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription&Token=abc';
    expect(validateAwsSnsUrl(url, REGION, false).ok).toBe(true);
    expect(validateAwsSnsUrl(url, REGION, true).ok).toBe(false);
  });

  it('still rejects an off-host SubscribeURL — a second SSRF primitive otherwise', () => {
    expect(
      validateAwsSnsUrl('https://evil.tld/?Action=ConfirmSubscription', REGION, false),
    ).toEqual({ ok: false, reason: 'host_not_allowed' });
  });
});
