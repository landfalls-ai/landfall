import { generateIdentity, publicIdentityOf, secretKeyBytes } from '../src/identity';

describe('identity (T007)', () => {
  it('generates a secp256k1 identity with hex and npub forms', () => {
    const id = generateIdentity();
    expect(id.secretKey).toMatch(/^[0-9a-f]{64}$/);
    expect(id.pubkey).toMatch(/^[0-9a-f]{64}$/);
    expect(id.npub).toMatch(/^npub1[02-9ac-hj-np-z]+$/);
    expect(publicIdentityOf(id.secretKey)).toEqual({ pubkey: id.pubkey, npub: id.npub });
  });

  it('never yields the same key twice', () => {
    expect(generateIdentity().secretKey).not.toEqual(generateIdentity().secretKey);
  });

  it('rejects malformed secret keys', () => {
    expect(() => secretKeyBytes('abc')).toThrow(/64 lowercase hex/);
    expect(() => secretKeyBytes('A'.repeat(64))).toThrow(/64 lowercase hex/);
  });
});
