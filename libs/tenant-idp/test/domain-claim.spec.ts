// Feature 043, task T034 — domain normalisation and the TXT predicate.

import {
  domainOfEmail,
  normalizeDomain,
  txtRecordsProve,
  verificationRecordName,
  verificationRecordValue,
} from '../src/domain-claim';
import { safeReturnTo, safeCliPort } from '../src/return-to';

describe('normalizeDomain', () => {
  it('lowercases, strips a trailing dot, and punycodes', () => {
    expect(normalizeDomain('ACME.COM')).toEqual({ ok: true, domain: 'acme.com' });
    expect(normalizeDomain('acme.com.')).toEqual({ ok: true, domain: 'acme.com' });
    expect(normalizeDomain('  Acme.Com  ')).toEqual({ ok: true, domain: 'acme.com' });
    // UTS-46: the unicode and punycode spellings must normalise to ONE stored
    // value, or a homograph could be claimed as though it were another domain.
    expect(normalizeDomain('münchen.de')).toEqual({ ok: true, domain: 'xn--mnchen-3ya.de' });
    expect(normalizeDomain('xn--mnchen-3ya.de')).toEqual({ ok: true, domain: 'xn--mnchen-3ya.de' });
  });

  it('refuses a public suffix — nobody owns `co.uk`', () => {
    for (const d of ['co.uk', 'com.au', 'github.io', 'vercel.app']) {
      expect(normalizeDomain(d)).toMatchObject({ ok: false, reason: 'public_suffix' });
    }
  });

  it('refuses a consumer mail domain — a claim on gmail.com would auto-link every Gmail account', () => {
    for (const d of ['gmail.com', 'outlook.com', 'proton.me', 'yahoo.com', 'icloud.com']) {
      expect(normalizeDomain(d)).toMatchObject({ ok: false, reason: 'free_mail' });
    }
  });

  it('refuses a single label, an IP literal, and a malformed value', () => {
    expect(normalizeDomain('localhost')).toMatchObject({ ok: false, reason: 'single_label' });
    expect(normalizeDomain('10.0.0.1')).toMatchObject({ ok: false, reason: 'ip_literal' });
    expect(normalizeDomain('acme.com/path')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(normalizeDomain('user@acme.com')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(normalizeDomain('acme.com:443')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(normalizeDomain('')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(normalizeDomain('-acme.com')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(normalizeDomain('a'.repeat(260))).toMatchObject({ ok: false, reason: 'too_long' });
  });

  it('accepts an ordinary corporate domain and subdomain', () => {
    expect(normalizeDomain('acme.co.uk')).toEqual({ ok: true, domain: 'acme.co.uk' });
    expect(normalizeDomain('eng.acme.com')).toEqual({ ok: true, domain: 'eng.acme.com' });
  });
});

describe('domainOfEmail', () => {
  it('takes the part after the LAST @', () => {
    expect(domainOfEmail('a.b@acme.com')).toBe('acme.com');
    expect(domainOfEmail('"weird@name"@acme.com')).toBe('acme.com');
    expect(domainOfEmail('UPPER@ACME.COM')).toBe('acme.com');
  });
  it('returns undefined for a malformed or unclaimable domain', () => {
    expect(domainOfEmail('nobody')).toBeUndefined();
    expect(domainOfEmail('@acme.com')).toBeUndefined();
    expect(domainOfEmail('a@')).toBeUndefined();
    expect(domainOfEmail('a@gmail.com')).toBeUndefined(); // free-mail: never claimable
  });
});

describe('txtRecordsProve', () => {
  const token = 'a'.repeat(64);

  it('joins the chunks of a long TXT record before comparing', () => {
    // DNS splits a TXT record above 255 bytes into chunks. Forgetting to join
    // is the classic cause of "the record is right there but it will not verify".
    const value = verificationRecordValue(token);
    const chunked = [value.slice(0, 20), value.slice(20)];
    expect(txtRecordsProve([chunked], token)).toBe(true);
  });

  it('matches only an EXACT value, so an unrelated record on the same name does not satisfy it', () => {
    expect(txtRecordsProve([[verificationRecordValue(token)]], token)).toBe(true);
    expect(txtRecordsProve([[`prefix ${verificationRecordValue(token)}`]], token)).toBe(false);
    expect(txtRecordsProve([[verificationRecordValue('b'.repeat(64))]], token)).toBe(false);
    expect(txtRecordsProve([['v=spf1 include:_spf.google.com ~all']], token)).toBe(false);
    expect(txtRecordsProve([], token)).toBe(false);
  });

  it('finds the value among several records on the same name', () => {
    expect(
      txtRecordsProve([['v=spf1 ~all'], [verificationRecordValue(token)], ['other']], token),
    ).toBe(true);
  });
});

describe('verificationRecordName', () => {
  it('is the documented subdomain of the claimed domain', () => {
    expect(verificationRecordName('acme.com')).toBe('_landfall-verification.acme.com');
  });
});

// ── task T043 — open-redirect prevention ──────────────────────────────────
describe('safeReturnTo', () => {
  it('accepts an ordinary same-origin path', () => {
    expect(safeReturnTo('/o/acme/incidents/42')).toBe('/o/acme/incidents/42');
    expect(safeReturnTo('/o?tab=open#top')).toBe('/o?tab=open#top');
  });

  it.each([
    ['//evil.test/steal'], // protocol-relative
    ['/\\evil.test'], // some parsers normalise this to //
    ['/\\/evil.test'],
    ['https://evil.test'],
    ['javascript:alert(1)'],
    ['/x/../../etc/passwd'],
    ['/x\\..\\y'],
    ['o/acme'], // not rooted
    [''],
    [null],
    [undefined],
    [42],
    ['/' + 'a'.repeat(600)],
  ])('falls back to the default for %p', (value) => {
    expect(safeReturnTo(value)).toBe('/o');
  });

  it('refuses a value containing a control character, which could split a header', () => {
    expect(safeReturnTo('/o\r\nLocation: https://evil.test')).toBe('/o');
    expect(safeReturnTo('/o\n')).toBe('/o');
  });
});

describe('safeCliPort', () => {
  it('accepts a non-privileged port and refuses everything else', () => {
    expect(safeCliPort(51234)).toBe(51234);
    expect(safeCliPort('51234')).toBe(51234);
    expect(safeCliPort(1024)).toBe(1024);
    expect(safeCliPort(65535)).toBe(65535);
    for (const bad of [80, 443, 1023, 0, -1, 65536, 1.5, 'abc', null, undefined]) {
      expect(safeCliPort(bad)).toBeUndefined();
    }
  });
});
