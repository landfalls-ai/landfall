// signing.ts — sha256 hashing + ed25519 manifest signing/verification.
// (Feature 003, T008.)
//
// A malicious agent cannot forge a manifest because it has no signing key. The
// key here is held by a KeyProvider: the default EphemeralKeyProvider generates
// a keypair in-process (dev/test); production injects a VaultKeyProvider so the
// private key lives in Vault (constitution §14) and never on disk.

import { createHash, generateKeyPairSync, sign as edSign, verify as edVerify } from 'node:crypto';
import { canonicalize, type ManifestBody, type ModuleManifest } from '../manifest/manifest';

/** `sha256:<hex>` content hash of an artifact — the id the runtime host verifies. */
export function sha256(bytes: Uint8Array): string {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

/** The seam for key custody. Production impl reads/signs via Vault. */
export interface KeyProvider {
  readonly keyId: string;
  privateKeyPem(): string;
  publicKeyPem(): string;
}

/** Dev/test key provider: one ed25519 keypair generated in-process. */
export class EphemeralKeyProvider implements KeyProvider {
  readonly keyId = 'build-farm/ed25519';
  private readonly priv: string;
  private readonly pub: string;

  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    this.priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    this.pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  }

  privateKeyPem(): string {
    return this.priv;
  }
  publicKeyPem(): string {
    return this.pub;
  }
}

/** Sign a manifest body, returning the full signed manifest. */
export function signManifest(body: ManifestBody, keys: KeyProvider): ModuleManifest {
  const bytes = Buffer.from(canonicalize(body));
  const sig = edSign(null, bytes, keys.privateKeyPem()).toString('base64');
  return { ...body, sig };
}

/** Verify a manifest's signature against the public key. */
export function verifyManifest(manifest: ModuleManifest, keys: KeyProvider): boolean {
  const { sig, ...body } = manifest;
  if (!sig) return false;
  const bytes = Buffer.from(canonicalize(body));
  try {
    return edVerify(null, bytes, keys.publicKeyPem(), Buffer.from(sig, 'base64'));
  } catch {
    return false;
  }
}
