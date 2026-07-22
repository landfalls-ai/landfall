// registry.ts — the signed module store. (Feature 003, T009.)
//
// Holds compiled artifacts + their signed manifests. `getManifest` refuses any
// manifest whose signature does not verify (tamper/forgery protection); the
// runtime host additionally checks sha256(artifact) === manifest.hash before it
// will instantiate. In-memory here; production persists artifacts to object
// storage + manifests to Postgres (RLS), same interface.

import type { ModuleManifest } from '../manifest/manifest';
import { verifyManifest, type KeyProvider } from '../signing/signing';

export class BadSignatureError extends Error {
  readonly code = 'BadSignature';
}

export class ModuleRegistry {
  private readonly artifacts = new Map<string, Uint8Array>();
  private readonly manifests = new Map<string, ModuleManifest>();

  constructor(private readonly keys: KeyProvider) {}

  /** Publish a signed module (called by the build pipeline). */
  put(moduleId: string, artifact: Uint8Array, manifest: ModuleManifest): void {
    this.artifacts.set(moduleId, artifact);
    this.manifests.set(moduleId, manifest);
  }

  getArtifact(moduleId: string): Uint8Array | undefined {
    return this.artifacts.get(moduleId);
  }

  /** Resolve a manifest, throwing if its signature does not verify. */
  getManifest(moduleId: string): ModuleManifest | undefined {
    const manifest = this.manifests.get(moduleId);
    if (!manifest) return undefined;
    if (!verifyManifest(manifest, this.keys)) {
      throw new BadSignatureError(`manifest signature invalid for ${moduleId}`);
    }
    return manifest;
  }

  list(): ModuleManifest[] {
    const out: ModuleManifest[] = [];
    for (const id of this.manifests.keys()) {
      try {
        const m = this.getManifest(id);
        if (m) out.push(m);
      } catch {
        /* skip unverifiable */
      }
    }
    return out;
  }
}
