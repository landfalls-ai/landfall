// attestation.ts — NIP-OA owner attestation checks (feature
// 20260905-104436-buzz-acp-integration, research.md R1).
//
// A Buzz channel owner vouches for a bot identity by signing
// `"nostr:agent-auth:" || agentPubkey || ":" || conditions` with their own key;
// the resulting `["auth", ownerPubkey, conditions, sig]` tag rides on every event
// the bot signs, and Buzz's relay verifies it as the membership-gate fallback for
// closed channels. Landfall stores the tag as a NON-secret (it is public by
// construction) but MUST check it before storing, so an admin who pastes a tag
// signed for a different pubkey learns so at paste time rather than at the first
// silently-dropped post.
import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { secretKeyBytes } from './identity';
import { isAuthTag, TAG_AUTH_LITERAL, type AuthTag } from './events';

/** The exact preimage NIP-OA signs, before hashing. */
export function attestationPreimage(agentPubkey: string, conditions: string): string {
  return `nostr:agent-auth:${agentPubkey}:${conditions}`;
}

/**
 * True when `tag` is a well-formed owner attestation whose signature verifies
 * for `agentPubkey`. Never throws: a malformed tag is simply not valid.
 */
export function verifyAuthTag(agentPubkey: string, tag: unknown): tag is AuthTag {
  if (!isAuthTag(tag)) return false;
  const [, ownerPubkey, conditions, sig] = tag;
  try {
    const digest = sha256(utf8ToBytes(attestationPreimage(agentPubkey, conditions)));
    return schnorr.verify(hexToBytes(sig), digest, hexToBytes(ownerPubkey));
  } catch {
    return false;
  }
}

/**
 * The OWNER side of NIP-OA: sign an attestation for `agentPubkey` with the
 * owner's secret key. Used by tests and by the docs' owner-side instructions;
 * Landfall itself never holds an owner key.
 */
export function signAttestation(ownerSecretKeyHex: string, agentPubkey: string, conditions = ''): AuthTag {
  const sk = secretKeyBytes(ownerSecretKeyHex);
  const ownerPubkey = bytesToHex(schnorr.getPublicKey(sk));
  const digest = sha256(utf8ToBytes(attestationPreimage(agentPubkey, conditions)));
  return [TAG_AUTH_LITERAL, ownerPubkey, conditions, bytesToHex(schnorr.sign(digest, sk))];
}
