// Feature 043, task T021 — key-set policy (FR-038).

import { rsaModulusBits, validateJwks, MAX_JWKS_KEYS } from '../src/jwks-policy';

/** A base64url modulus of exactly `bits` bits. */
function modulus(bits: number): string {
  return 'A'.repeat(Math.ceil((bits / 8) * (4 / 3)));
}

const rsa2048 = { kty: 'RSA', use: 'sig', kid: 'a', alg: 'RS256', n: modulus(2048), e: 'AQAB' };

describe('validateJwks — the two fatal conditions', () => {
  it('refuses a key set advertising `alg: none`', () => {
    const verdict = validateJwks({ keys: [rsa2048, { kty: 'RSA', alg: 'none', n: modulus(2048) }] });
    expect(verdict).toMatchObject({ ok: false, reason: 'alg_none' });
  });

  it('refuses a symmetric key — the key set is PUBLIC, so an oct key is a signing key anyone can use', () => {
    const verdict = validateJwks({ keys: [{ kty: 'oct', k: 'c2VjcmV0', alg: 'HS256' }] });
    expect(verdict).toMatchObject({ ok: false, reason: 'symmetric_key' });
  });

  it('refuses a symmetric key even when a legitimate key is present', () => {
    const verdict = validateJwks({ keys: [rsa2048, { kty: 'oct', k: 'c2VjcmV0' }] });
    expect(verdict).toMatchObject({ ok: false, reason: 'symmetric_key' });
  });
});

describe('validateJwks — key strength and count', () => {
  it('refuses RSA below 2048 bits', () => {
    const verdict = validateJwks({
      keys: [{ kty: 'RSA', alg: 'RS256', n: modulus(1024), e: 'AQAB' }],
    });
    expect(verdict).toMatchObject({ ok: false, reason: 'rsa_key_too_short' });
  });

  it('accepts RSA at exactly 2048 bits', () => {
    expect(validateJwks({ keys: [rsa2048] })).toMatchObject({ ok: true });
  });

  it('refuses more than the key-count cap', () => {
    const keys = Array.from({ length: MAX_JWKS_KEYS + 1 }, (_, i) => ({ ...rsa2048, kid: `k${i}` }));
    expect(validateJwks({ keys })).toMatchObject({ ok: false, reason: 'too_many_keys' });
  });

  it('refuses an empty or malformed key set rather than treating it as permissive', () => {
    expect(validateJwks({ keys: [] })).toMatchObject({ ok: false, reason: 'empty' });
    expect(validateJwks({})).toMatchObject({ ok: false, reason: 'malformed' });
    expect(validateJwks(null)).toMatchObject({ ok: false, reason: 'malformed' });
    expect(validateJwks('{}')).toMatchObject({ ok: false, reason: 'malformed' });
  });
});

describe('validateJwks — acceptable key types', () => {
  it('accepts EC keys and derives the algorithm from the curve', () => {
    const verdict = validateJwks({ keys: [{ kty: 'EC', crv: 'P-256', use: 'sig', x: 'a', y: 'b' }] });
    expect(verdict).toMatchObject({ ok: true });
    expect(verdict.ok && verdict.algorithms).toContain('ES256');
  });

  it('accepts an Ed25519 key as EdDSA', () => {
    const verdict = validateJwks({ keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'a' }] });
    expect(verdict.ok && verdict.algorithms).toContain('EdDSA');
  });

  it('skips an encryption key rather than refusing the whole set — real providers publish both', () => {
    const verdict = validateJwks({
      keys: [rsa2048, { kty: 'RSA', use: 'enc', alg: 'RSA-OAEP', n: modulus(2048) }],
    });
    expect(verdict).toMatchObject({ ok: true });
  });

  it('refuses an unknown key type', () => {
    expect(validateJwks({ keys: [{ kty: 'MAGIC' }] })).toMatchObject({
      ok: false,
      reason: 'unsupported_kty',
    });
  });

  it('refuses a set whose only signing key is unusable', () => {
    expect(validateJwks({ keys: [{ kty: 'RSA', use: 'enc', n: modulus(2048) }] })).toMatchObject({
      ok: false,
      reason: 'no_usable_key',
    });
  });
});

describe('rsaModulusBits', () => {
  it('reads the modulus length without decoding it', () => {
    expect(rsaModulusBits(modulus(2048))).toBeGreaterThanOrEqual(2048);
    expect(rsaModulusBits(modulus(1024))).toBeLessThan(2048);
  });
});
