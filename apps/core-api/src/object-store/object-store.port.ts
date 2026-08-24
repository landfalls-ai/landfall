// object-store.port.ts — the byte-storage seam (feature 025, Constitution I:
// buy/adopt over build; extracted to a shared module by feature 051 so a
// second feature — audio recordings — binds the SAME adapter rather than a
// second S3 client appearing). Artifact/audio BYTES live in an adopted
// S3-compatible object store, reached only through this port. The abstract
// class doubles as the Nest DI token, so the S3 adapter (or an in-memory fake
// in tests) is injected without the service knowing which. Keys are always
// server-derived, tenant+incident-prefixed keys — never client input.

/** A fetched object: its raw bytes + the content type it was stored with. */
export interface StoredObject {
  bytes: Buffer;
  contentType: string;
}

/**
 * Minimal object-store contract: put bytes at a key, get them back, check
 * existence, delete them. `delete` was added by feature 051 — this port's
 * doc comment used to say "no delete — retention/lifecycle is a deploy-time
 * concern per the spec's scope boundary"; feature 051 is the change of that
 * boundary. Deliberately no listing method (research §2).
 */
export abstract class ObjectStore {
  abstract put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  abstract get(key: string): Promise<StoredObject | null>;
  abstract exists(key: string): Promise<boolean>;
  /** Idempotent: deleting an already-absent key is success, not an error. */
  abstract delete(key: string): Promise<void>;
  /**
   * 20260825-service-extraction-roadmap US5: a short-lived presigned PUT URL
   * for `key`, pinned to `contentType`, the exact `contentLength`, and the client-declared sha256
   * (base64 digest, signed in as `x-amz-checksum-sha256` so a store that
   * enforces checksums rejects mismatched bytes at upload time). The server
   * still re-verifies the digest at finalize — the signature is enforcement,
   * not the only line (contracts/artifact-grants.md).
   */
  abstract presignPut(
    key: string,
    contentType: string,
    checksumSha256Base64: string,
    contentLength: number,
    expiresSeconds: number,
  ): Promise<string>;
}
