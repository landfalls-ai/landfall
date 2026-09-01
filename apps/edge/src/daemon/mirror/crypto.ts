// crypto.ts — payload-column encryption for the Edge local mirror
// (Landfall Edge T028; `data-model.md` §10, FR-014).
//
// ⚠️ `PRAGMA key` IS NOT AN OPTION AND MUST NOT BE REACHED FOR. This was
// verified empirically on Node 22.23.1 rather than assumed: `node:sqlite`
// ACCEPTS `PRAGMA key`, SILENTLY IGNORES IT, and leaves a file whose first
// sixteen bytes are still `SQLite format 3.` — i.e. a perfectly readable
// database that a reader has every reason to believe is encrypted. That is
// worse than no encryption at all, because it is encryption somebody has
// already stopped worrying about. `test/mirror-encryption.spec.ts` greps the
// real file for a captured phrase precisely so a future "simplification" back
// to `PRAGMA key` fails loudly.
//
// ⚠️ FILEVAULT IS NOT AN ANSWER EITHER. It protects a powered-off disk. FR-014's
// actual threat is a RUNNING laptop with seven days of raw capture on it, which
// is the state a responder's machine is in for the entire incident and for a
// week afterwards.
//
// WHAT STAYS PLAINTEXT, AND WHY THAT IS A DESIGN RATHER THAN A COMPROMISE:
// `id`, `created_at`, `incident_id`, `kind` and `redaction_count`. The 7-day
// reaper has to be able to `DELETE ... WHERE created_at < ?` and the offline
// queue has to be able to count and order pending entries WITHOUT THE KEY —
// during a Keychain prompt, on a locked keychain, after a key rotation. A
// design where the purge cannot run unless the key is available is a design
// where raw capture outlives its window exactly when it matters most.
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
/** 96-bit nonce — the size GCM is specified for and the only size at which the
 * standard's collision bound applies as stated. */
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** macOS Keychain coordinates. A generic password in the login keychain, which
 * is what `security` manipulates and what an MDM-managed machine already backs
 * up and locks with the user session. */
export const KEYCHAIN_SERVICE = 'ai.landfalls.edge';
export const KEYCHAIN_ACCOUNT = 'mirror-encryption-key';

/** Thrown when the key cannot be obtained. FAILS CLOSED: a mirror that cannot
 * encrypt does not fall back to writing plaintext. */
export class MirrorKeyUnavailableError extends Error {
  constructor(reason: string) {
    // Names the failure, never the key material or the keychain output — an
    // error message is a log line.
    super(`Landfall Edge cannot access its local mirror key: ${reason}`);
    this.name = 'MirrorKeyUnavailableError';
  }
}

/** Thrown when a stored payload fails to decrypt or authenticate. */
export class MirrorDecryptError extends Error {
  constructor(reason: string) {
    super(`Landfall Edge could not read a local mirror row: ${reason}`);
    this.name = 'MirrorDecryptError';
  }
}

/**
 * Where the key comes from.
 *
 * An interface rather than a direct `security` call, for two reasons that are
 * both real: Electron's `safeStorage` is the better source when the panel
 * process is available (it uses the same Keychain but handles the entitlement
 * and the prompt), and the DAEMON runs headless under `ELECTRON_RUN_AS_NODE=1`
 * where `safeStorage` is not available. One seam, two implementations, and a
 * third for tests that must not touch the developer's real keychain.
 */
export interface MirrorKeyStore {
  /** Returns the 32-byte key, creating it on first use. */
  getOrCreateKey(): Buffer;
}

/**
 * The macOS Keychain implementation, via `/usr/bin/security`.
 *
 * NEVER A CONFIG FILE. A key beside the database it protects is not a key.
 *
 * The key is stored base64-encoded because `security` round-trips text, and it
 * is read with `-w` so only the password is printed. `execFileSync` (not
 * `exec`) so nothing is passed through a shell — the account and service are
 * constants here, but a shell in this path would be a shell in the credential
 * path, and that is not a thing to leave for later.
 */
export class KeychainMirrorKeyStore implements MirrorKeyStore {
  constructor(
    private readonly service = KEYCHAIN_SERVICE,
    private readonly account = KEYCHAIN_ACCOUNT,
  ) {}

  getOrCreateKey(): Buffer {
    const existing = this.read();
    if (existing) return existing;
    const key = randomBytes(KEY_BYTES);
    this.write(key);
    const confirmed = this.read();
    if (!confirmed) {
      throw new MirrorKeyUnavailableError('the key was written but could not be read back');
    }
    // Read-back is not paranoia: a keychain that accepts a write and returns
    // nothing leaves a database encrypted under a key nobody can produce again,
    // which is data loss discovered a week later.
    if (confirmed.length !== KEY_BYTES || !timingSafeEqual(confirmed, key)) {
      throw new MirrorKeyUnavailableError('the key read back did not match the key written');
    }
    return confirmed;
  }

  private read(): Buffer | undefined {
    try {
      const out = execFileSync(
        '/usr/bin/security',
        ['find-generic-password', '-s', this.service, '-a', this.account, '-w'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
      if (!out) return undefined;
      const key = Buffer.from(out, 'base64');
      return key.length === KEY_BYTES ? key : undefined;
    } catch {
      // `security` exits non-zero when the item does not exist, which is the
      // normal first-run case and not an error.
      return undefined;
    }
  }

  private write(key: Buffer): void {
    try {
      execFileSync(
        '/usr/bin/security',
        [
          'add-generic-password',
          '-s',
          this.service,
          '-a',
          this.account,
          '-w',
          key.toString('base64'),
          '-U',
        ],
        { stdio: 'ignore' },
      );
    } catch (error) {
      throw new MirrorKeyUnavailableError(
        `the macOS Keychain refused to store it (${error instanceof Error ? error.name : 'unknown'})`,
      );
    }
  }
}

/**
 * An in-memory key store for tests and for the local harness.
 *
 * Deliberately NOT a fallback the production path can silently reach: nothing
 * selects this automatically. A daemon that could quietly downgrade from the
 * Keychain to a process-lifetime key would produce a mirror that reads fine
 * today and is unreadable after a restart, which is the worst of both.
 */
export class InMemoryMirrorKeyStore implements MirrorKeyStore {
  private key?: Buffer;
  constructor(key?: Buffer) {
    if (key) {
      if (key.length !== KEY_BYTES) throw new MirrorKeyUnavailableError('key must be 32 bytes');
      this.key = key;
    }
  }
  getOrCreateKey(): Buffer {
    this.key ??= randomBytes(KEY_BYTES);
    return this.key;
  }
}

/**
 * The additional authenticated data for a row: `(id, created_at)`.
 *
 * This is what stops a row being MOVED. Both fields are plaintext columns, so an
 * attacker with file access can read them — but they cannot swap row A's
 * ciphertext onto row B's id, or backdate a row past the 7-day reaper, without
 * the GCM tag failing. Binding the ciphertext to the two columns the reaper and
 * the queue depend on is exactly the point of leaving those two in the clear.
 */
export function rowAad(id: string, createdAt: string): Buffer {
  // NUL-separated rather than space-separated, and the escape is written
    // out rather than embedded so the separator is visible in a diff. A
    // printable separator would let a crafted id containing it produce the
    // same AAD as a different (id, created_at) pair — the classic
    // concatenation ambiguity, and the whole value of the AAD is that two
    // different rows can never share one.
    return Buffer.from(`${id}\u0000${createdAt}`, 'utf8');
}

/**
 * Encrypt one payload for storage. Layout: `nonce || tag || ciphertext`.
 *
 * A fresh 96-bit nonce PER ROW, from `randomBytes`. Never a counter, never
 * derived from the id: a repeated (key, nonce) pair in GCM does not degrade
 * gracefully, it leaks the XOR of the two plaintexts and the authentication key.
 */
export function encryptPayload(
  plaintext: string,
  key: Buffer,
  id: string,
  createdAt: string,
): Buffer {
  if (key.length !== KEY_BYTES) throw new MirrorKeyUnavailableError('key must be 32 bytes');
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce);
  cipher.setAAD(rowAad(id, createdAt));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

/**
 * Decrypt one stored payload, verifying the tag AND the AAD.
 *
 * Throws {@link MirrorDecryptError} on any failure and NEVER returns partial
 * plaintext: GCM's guarantee is that authentication precedes use, and a
 * best-effort decrypt would hand a caller attacker-chosen bytes.
 */
export function decryptPayload(
  stored: Buffer,
  key: Buffer,
  id: string,
  createdAt: string,
): string {
  if (key.length !== KEY_BYTES) throw new MirrorKeyUnavailableError('key must be 32 bytes');
  if (stored.length < NONCE_BYTES + TAG_BYTES) {
    throw new MirrorDecryptError('stored payload is truncated');
  }
  const nonce = stored.subarray(0, NONCE_BYTES);
  const tag = stored.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
  const body = stored.subarray(NONCE_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, nonce);
  decipher.setAAD(rowAad(id, createdAt));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    // The message names the failure class and nothing about the row's content.
    throw new MirrorDecryptError('authentication failed — the row was altered, moved or re-keyed');
  }
}

export const MIRROR_CRYPTO = {
  ALGORITHM,
  KEY_BYTES,
  NONCE_BYTES,
  TAG_BYTES,
} as const;
