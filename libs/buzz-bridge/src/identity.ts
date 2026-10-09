// identity.ts — the Landfall bot's Nostr identity (feature
// 20260905-104436-buzz-acp-integration, research D8/R5).
//
// Generated server-side and never exported: the secret key goes straight into
// the SecretsBackend, the public half is a non-secret so it stays readable during
// a secrets outage. `npub` is only a display encoding of the same public key.
import { generateSecretKey, getPublicKey, nip19, utils } from 'nostr-tools';

export interface BuzzIdentity {
  /** 64-hex secp256k1 secret key. Never leaves the secrets backend. */
  secretKey: string;
  /** 64-hex x-only public key (the Nostr pubkey). */
  pubkey: string;
  /** bech32 display form of `pubkey`. */
  npub: string;
}

export function generateIdentity(): BuzzIdentity {
  const sk = generateSecretKey();
  const pubkey = getPublicKey(sk);
  return { secretKey: utils.bytesToHex(sk), pubkey, npub: nip19.npubEncode(pubkey) };
}

/** Public half of a stored secret key, for rotation checks and display. */
export function publicIdentityOf(secretKeyHex: string): Pick<BuzzIdentity, 'pubkey' | 'npub'> {
  const pubkey = getPublicKey(secretKeyBytes(secretKeyHex));
  return { pubkey, npub: nip19.npubEncode(pubkey) };
}

const HEX_64 = /^[0-9a-f]{64}$/;

export function secretKeyBytes(secretKeyHex: string): Uint8Array {
  if (!HEX_64.test(secretKeyHex)) {
    throw new Error('buzz-bridge: secret key must be 64 lowercase hex characters');
  }
  return utils.hexToBytes(secretKeyHex);
}
