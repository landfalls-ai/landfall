// domain-claim.ts — feature 043, task T034.
//
// Domain normalisation and the TXT-record predicate. Pure; the DNS lookup lives
// in the Nest service.
//
// A verified domain claim does two jobs, and both are security-load-bearing:
//   1. it is what makes email-domain sign-in routing safe (research Decision 2);
//   2. it is the trust anchor for automatic account linking (Decision 8) —
//      without it, any IdP asserting `email_verified` for `ceo@othercompany.com`
//      would be an account-takeover primitive.
// It is not decorative, and it is not a convenience.

/** The DNS label the verification value is published under. */
export const VERIFICATION_LABEL = '_landfall-verification';

/** The prefix of the published TXT value, so unrelated records are ignored. */
export const VERIFICATION_PREFIX = 'landfall-domain-verification=';

export type DomainRefusalReason =
  | 'malformed'
  | 'too_long'
  | 'public_suffix'
  | 'free_mail'
  | 'ip_literal'
  | 'single_label';

export type DomainVerdict =
  | { ok: true; domain: string }
  | { ok: false; reason: DomainRefusalReason; detail: string };

/**
 * Public suffixes an organization may not claim. Not the full PSL — pulling in
 * a multi-megabyte list that must be kept current is disproportionate here, and
 * a stale PSL is its own failure mode. This is the set that actually matters:
 * the two-label suffixes people mistype into a domain field, plus a structural
 * rule (a single label is always refused) that catches the rest.
 */
const PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'sch.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'net.nz', 'org.nz', 'govt.nz',
  'co.jp', 'or.jp', 'ne.jp', 'ac.jp', 'go.jp',
  'com.br', 'net.br', 'org.br', 'gov.br',
  'co.in', 'net.in', 'org.in', 'gov.in',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn',
  'co.za', 'org.za', 'net.za', 'gov.za',
  'com.mx', 'com.ar', 'com.sg', 'com.hk', 'com.tw', 'com.tr',
  'co.il', 'co.kr', 'co.id', 'co.th',
  'github.io', 'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev',
  'appspot.com', 'cloudfront.net', 'amazonaws.com', 'azurewebsites.net',
]);

/**
 * Consumer mail domains. NOBODY owns `gmail.com` in the sense this feature
 * means, and a verified claim on one would let its holder auto-link every
 * Gmail-addressed account in the platform.
 */
const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'msn.com', 'yahoo.com', 'ymail.com', 'aol.com', 'icloud.com', 'me.com',
  'mac.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net',
  'mail.com', 'zoho.com', 'yandex.com', 'yandex.ru', 'qq.com', '163.com',
  '126.com', 'naver.com', 'daum.net', 'fastmail.com', 'hushmail.com',
  'tutanota.com', 'tuta.io', 'mailinator.com', 'example.com', 'example.org',
]);

/**
 * Normalise and validate a domain for claiming: lowercase, trailing dot
 * stripped, IDNA/punycode-encoded, and refused if it is a public suffix, a
 * free-mail domain, an IP literal, or a single label.
 */
export function normalizeDomain(input: string): DomainVerdict {
  const trimmed = input.trim().toLowerCase().replace(/\.+$/, '');
  if (!trimmed) return { ok: false, reason: 'malformed', detail: 'domain is empty' };
  if (trimmed.length > 253) {
    return { ok: false, reason: 'too_long', detail: 'domain exceeds 253 characters' };
  }
  if (trimmed.includes('/') || trimmed.includes('@') || trimmed.includes(':')) {
    return { ok: false, reason: 'malformed', detail: 'domain contains a path, port or userinfo' };
  }

  // IDNA/punycode via the URL parser, which implements UTS-46 — so `münchen.de`
  // and `xn--mnchen-3ya.de` normalise to the same stored value, and a
  // homograph cannot be claimed as if it were a different domain.
  let ascii: string;
  try {
    const parsed = new URL(`https://${trimmed}`);
    ascii = parsed.hostname;
  } catch {
    return { ok: false, reason: 'malformed', detail: 'domain is not a valid hostname' };
  }
  if (ascii !== trimmed && !/^[a-z0-9.-]+$/.test(trimmed)) {
    // Unicode input was punycoded — fine. (A pure-ASCII mismatch would mean the
    // parser rewrote something, which the checks below catch.)
  }

  if (ascii.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(ascii)) {
    return { ok: false, reason: 'ip_literal', detail: 'an IP address is not a domain' };
  }

  const labels = ascii.split('.');
  if (labels.length < 2) {
    return { ok: false, reason: 'single_label', detail: 'a domain must have at least two labels' };
  }
  for (const label of labels) {
    if (!label || label.length > 63 || label.startsWith('-') || label.endsWith('-')) {
      return { ok: false, reason: 'malformed', detail: `invalid label: "${label}"` };
    }
  }

  if (PUBLIC_SUFFIXES.has(ascii)) {
    return { ok: false, reason: 'public_suffix', detail: `"${ascii}" is a public suffix` };
  }
  if (FREE_MAIL_DOMAINS.has(ascii)) {
    return {
      ok: false,
      reason: 'free_mail',
      detail: `"${ascii}" is a consumer mail provider and cannot be claimed by an organization`,
    };
  }

  return { ok: true, domain: ascii };
}

/** The domain part of an email address, normalised. `undefined` if malformed. */
export function domainOfEmail(email: string): string | undefined {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return undefined;
  const verdict = normalizeDomain(email.slice(at + 1));
  return verdict.ok ? verdict.domain : undefined;
}

/** Where the organization must publish its verification value. */
export function verificationRecordName(domain: string): string {
  return `${VERIFICATION_LABEL}.${domain}`;
}

/** The exact TXT value the organization must publish. */
export function verificationRecordValue(token: string): string {
  return `${VERIFICATION_PREFIX}${token}`;
}

/**
 * True when the TXT records returned by DNS contain this claim's value.
 *
 * `dns.resolveTxt` yields an array of string CHUNKS per record, because a TXT
 * record longer than 255 bytes is split — joining is required, and forgetting
 * to join is a classic cause of "the record is right there but verification
 * fails".
 *
 * The comparison is exact and constant in shape: a record merely *containing*
 * the token would let an unrelated record on the same name satisfy the check.
 */
export function txtRecordsProve(records: string[][], token: string): boolean {
  const expected = verificationRecordValue(token);
  return records.some((chunks) => chunks.join('').trim() === expected);
}
