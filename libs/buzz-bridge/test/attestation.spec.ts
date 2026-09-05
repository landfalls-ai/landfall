// attestation.spec.ts — NIP-OA owner attestation verification: a tag an owner
// signed for THIS pubkey verifies; one signed for another pubkey, or by another
// owner, or malformed, does not — and none of those throws.
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { attestationPreimage, generateIdentity, secretKeyBytes, verifyAuthTag, type AuthTag } from '../src';

function attest(ownerSecretKey: string, agentPubkey: string, conditions = ''): AuthTag {
  const owner = generateIdentityFrom(ownerSecretKey);
  const digest = sha256(utf8ToBytes(attestationPreimage(agentPubkey, conditions)));
  const sig = bytesToHex(schnorr.sign(digest, secretKeyBytes(ownerSecretKey)));
  return ['auth', owner.pubkey, conditions, sig];
}

function generateIdentityFrom(secretKey: string): { pubkey: string } {
  return { pubkey: bytesToHex(schnorr.getPublicKey(secretKeyBytes(secretKey))) };
}

describe('verifyAuthTag', () => {
  const owner = generateIdentity();
  const bot = generateIdentity();

  it('accepts a tag the owner signed for this bot', () => {
    const tag = attest(owner.secretKey, bot.pubkey, 'kind=40002');
    expect(verifyAuthTag(bot.pubkey, tag)).toBe(true);
  });

  it('rejects a tag signed for a different bot', () => {
    const other = generateIdentity();
    const tag = attest(owner.secretKey, other.pubkey);
    expect(verifyAuthTag(bot.pubkey, tag)).toBe(false);
  });

  it('rejects a tag whose owner pubkey does not match the signature', () => {
    const tag = attest(owner.secretKey, bot.pubkey);
    const forged: AuthTag = ['auth', generateIdentity().pubkey, tag[2], tag[3]];
    expect(verifyAuthTag(bot.pubkey, forged)).toBe(false);
  });

  it('rejects malformed input without throwing', () => {
    expect(verifyAuthTag(bot.pubkey, null)).toBe(false);
    expect(verifyAuthTag(bot.pubkey, ['auth', 'nope', '', 'sig'])).toBe(false);
    expect(verifyAuthTag(bot.pubkey, ['auth', owner.pubkey, '', 'ff'.repeat(64)])).toBe(false);
  });
});
