// cert-url.ts — the `SigningCertURL` allow-list (contracts/sns-ingest.md §3).
//
// THIS IS THE BYPASS THE ENDPOINT MUST NOT HAVE.
//
// `SigningCertURL` is attacker-controlled input carried INSIDE the very message
// whose authenticity it is supposed to establish. A verifier that fetches
// whatever URL it is handed will cheerfully "verify" a forgery: the attacker
// signs their own message with their own key, hosts the matching certificate,
// and points `SigningCertURL` at it. Every check below exists to close exactly
// that, and pinning the hostname to ONE value also means the endpoint cannot be
// used as an SSRF primitive to make Landfall issue arbitrary outbound requests.

/** Why a `SigningCertURL` was rejected. Audited; never returned to the caller. */
export type CertUrlRejection =
  | 'unparseable'
  | 'not_https'
  | 'embedded_credentials'
  | 'host_not_allowed'
  | 'not_pem';

export type CertUrlResult =
  | { ok: true; url: URL }
  | { ok: false; reason: CertUrlRejection };

/** Escapes regex metacharacters so a config value can never widen the pattern. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The allowed signing-certificate host for `region`, ANCHORED AT BOTH ENDS.
 *
 * Anchoring is the whole point. Unanchored, `sns.us-east-1.amazonaws.com` also
 * matches `sns.us-east-1.amazonaws.com.evil.tld`. The region is escaped so that
 * a typo'd or hostile config value (`.*`) becomes a literal, never a wildcard —
 * `sns-validator`'s own default pattern, by contrast, accepts ANY region AND the
 * `.com.cn` China partition.
 */
export function buildCertHostPattern(region: string): RegExp {
  return new RegExp(`^sns\\.${escapeRegExp(region)}\\.amazonaws\\.com$`);
}

/**
 * Validates a `SigningCertURL` (or a `SubscribeURL` — §8 applies the identical
 * check, because that too is an outbound request the endpoint is being TOLD to
 * make).
 *
 * @param raw    the attacker-supplied URL string
 * @param region `SELFMON_AWS_REGION` — config-driven so tests can point at a
 *               stub host WITHOUT weakening the production default. There is
 *               deliberately no `NODE_ENV === 'test'` escape hatch anywhere in
 *               this path.
 * @param requirePem `true` for `SigningCertURL` (§3.4), `false` for
 *               `SubscribeURL` (which is a confirmation endpoint, not a cert).
 */
export function validateAwsSnsUrl(
  raw: string,
  region: string,
  requirePem: boolean,
): CertUrlResult {
  let url: URL;
  try {
    // Rule 1: parse structurally. NEVER regex or substring-test the raw string —
    // `https://evil.tld/?u=sns.us-east-1.amazonaws.com` defeats `includes()`, and
    // `https://user:pass@evil.tld/x.pem` defeats naive host extraction.
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'unparseable' };
  }

  // Rule 2: https only. Plaintext is MITM-able, which would hand an on-path
  // attacker the ability to substitute the certificate we verify against.
  if (url.protocol !== 'https:') {
    return { ok: false, reason: 'not_https' };
  }

  // Rule 5: no embedded credentials. Checked BEFORE the host so a URL like
  // `https://sns.us-east-1.amazonaws.com@evil.tld/x.pem` (where the "host" a
  // human reads is actually the userinfo) is rejected on its own terms.
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'embedded_credentials' };
  }

  // Rule 3: exactly one hostname, anchored. `url.hostname` (not `url.host`)
  // deliberately excludes any port, so the anchor cannot be sidestepped.
  if (!buildCertHostPattern(region).test(url.hostname)) {
    return { ok: false, reason: 'host_not_allowed' };
  }

  // Rule 4: a certificate lives at a `.pem` path. Checked on `url.pathname`, so
  // a `?x=.pem` query string does not satisfy it.
  if (requirePem && !url.pathname.endsWith('.pem')) {
    return { ok: false, reason: 'not_pem' };
  }

  return { ok: true, url };
}
