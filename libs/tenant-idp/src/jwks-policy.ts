// jwks-policy.ts — feature 043, task T021, FR-038.
//
// A customer's key set is customer-controlled data that Landfall will later use
// to decide whether an assertion is genuine. Two things must be impossible:
//
//   • `alg: none` — an "unsigned" assertion that verifies against nothing.
//   • symmetric (`oct`) keys — the classic algorithm-confusion attack. If a
//     symmetric key were accepted, an attacker who can read the key set (it is
//     PUBLIC by definition) could sign their own assertion with it.
//
// Both are refused structurally here, before a key ever reaches the verifier.

/** The asymmetric signature algorithms Landfall will accept from a provider. */
export const ACCEPTED_ALGS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
] as const;

export type AcceptedAlg = (typeof ACCEPTED_ALGS)[number];

/** Minimum RSA modulus, in bits. */
export const MIN_RSA_BITS = 2048;

/** Maximum number of keys in one set — a bound on cache and verification cost. */
export const MAX_JWKS_KEYS = 20;

export type JwksRefusalReason =
  | 'malformed'
  | 'empty'
  | 'too_many_keys'
  | 'alg_none'
  | 'symmetric_key'
  | 'unsupported_kty'
  | 'unsupported_alg'
  | 'rsa_key_too_short'
  | 'no_usable_key';

export type JwksVerdict =
  | { ok: true; keyCount: number; algorithms: AcceptedAlg[] }
  | { ok: false; reason: JwksRefusalReason; detail: string };

interface JwkLike {
  kty?: unknown;
  alg?: unknown;
  use?: unknown;
  kid?: unknown;
  n?: unknown;
  crv?: unknown;
}

function bad(reason: JwksRefusalReason, detail: string): JwksVerdict {
  return { ok: false, reason, detail };
}

/**
 * Length in bits of a base64url-encoded RSA modulus, without decoding it.
 *
 * base64url yields 4 characters per 3 bytes; the leading zero bytes a DER
 * encoder would strip are already absent, so the byte length is the modulus
 * length. Padding characters are not present in JWK base64url.
 */
export function rsaModulusBits(n: string): number {
  const clean = n.replace(/=+$/, '');
  const bytes = Math.floor((clean.length * 3) / 4);
  return bytes * 8;
}

/**
 * Validate a provider's key set. Returns the algorithms Landfall is willing to
 * accept from it, which the ID-token verification step then pins to.
 *
 * A key that is unusable (wrong `use`, unknown `kty`) is skipped rather than
 * fatal — real providers publish encryption keys alongside signing keys, and
 * refusing the whole set over one would break conformant providers. A key that
 * is *dangerous* (`alg: none`, symmetric) is fatal, because its presence says
 * something about the set as a whole.
 */
export function validateJwks(raw: unknown): JwksVerdict {
  if (raw === null || typeof raw !== 'object') {
    return bad('malformed', 'key set is not an object');
  }
  const keys = (raw as { keys?: unknown }).keys;
  if (!Array.isArray(keys)) {
    return bad('malformed', 'key set has no `keys` array');
  }
  if (keys.length === 0) {
    return bad('empty', 'key set contains no keys');
  }
  if (keys.length > MAX_JWKS_KEYS) {
    return bad('too_many_keys', `key set contains ${keys.length} keys; the limit is ${MAX_JWKS_KEYS}`);
  }

  const algorithms = new Set<AcceptedAlg>();

  for (const entry of keys as JwkLike[]) {
    if (entry === null || typeof entry !== 'object') {
      return bad('malformed', 'key set contains a non-object entry');
    }
    const alg = typeof entry.alg === 'string' ? entry.alg : undefined;
    const kty = typeof entry.kty === 'string' ? entry.kty : undefined;

    // FATAL: an unsigned algorithm anywhere in the set.
    if (alg !== undefined && alg.toLowerCase() === 'none') {
      return bad('alg_none', 'key set advertises `alg: none`');
    }
    // FATAL: a symmetric key. The key set is public; a symmetric key in it is
    // a signing key anyone can use.
    if (kty === 'oct') {
      return bad('symmetric_key', 'key set contains a symmetric (`oct`) key');
    }

    // Encryption keys are legitimately present; they are simply not signing keys.
    if (entry.use === 'enc') continue;

    if (kty === 'RSA') {
      if (typeof entry.n !== 'string') {
        return bad('malformed', 'RSA key has no modulus');
      }
      const bits = rsaModulusBits(entry.n);
      if (bits < MIN_RSA_BITS) {
        return bad(
          'rsa_key_too_short',
          `RSA key is ${bits} bits; the minimum is ${MIN_RSA_BITS}`,
        );
      }
      if (alg && !isAccepted(alg)) return bad('unsupported_alg', `unsupported algorithm: ${alg}`);
      algorithms.add((alg as AcceptedAlg) ?? 'RS256');
      if (!alg) {
        // A provider may omit `alg`; RSA keys in an OIDC key set are RS*/PS*.
        for (const a of ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'] as const) {
          algorithms.add(a);
        }
      }
      continue;
    }

    if (kty === 'EC') {
      if (alg && !isAccepted(alg)) return bad('unsupported_alg', `unsupported algorithm: ${alg}`);
      const byCurve: Record<string, AcceptedAlg> = {
        'P-256': 'ES256',
        'P-384': 'ES384',
        'P-521': 'ES512',
      };
      const derived = typeof entry.crv === 'string' ? byCurve[entry.crv] : undefined;
      const chosen = (alg as AcceptedAlg | undefined) ?? derived;
      if (!chosen) return bad('unsupported_alg', `EC key has an unsupported curve: ${String(entry.crv)}`);
      algorithms.add(chosen);
      continue;
    }

    if (kty === 'OKP') {
      if (alg && alg !== 'EdDSA') return bad('unsupported_alg', `unsupported algorithm: ${alg}`);
      algorithms.add('EdDSA');
      continue;
    }

    if (kty === undefined) {
      return bad('malformed', 'key set contains a key with no `kty`');
    }
    return bad('unsupported_kty', `unsupported key type: ${kty}`);
  }

  if (algorithms.size === 0) {
    return bad('no_usable_key', 'key set contains no usable signing key');
  }

  return {
    ok: true,
    keyCount: keys.length,
    algorithms: ACCEPTED_ALGS.filter((a) => algorithms.has(a)),
  };
}

function isAccepted(alg: string): alg is AcceptedAlg {
  return (ACCEPTED_ALGS as readonly string[]).includes(alg);
}
