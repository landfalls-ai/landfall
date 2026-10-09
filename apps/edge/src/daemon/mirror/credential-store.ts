// credential-store.ts — Landfall Edge organization sign-in
// (specs/20260911-153730-org-signin-dashboard, research.md R3, data-model.md §1).
//
// Holds the org-session refresh token (`OrgSession.refreshToken`) in the
// macOS Keychain, on the SAME `ai.landfalls.edge` service `mirror/crypto.ts`
// already uses for the local mirror's encryption key, and via the SAME
// `execFileSync('/usr/bin/security', …)`-only, never-a-shell discipline —
// but this is a NEW class, not a literal extension of `KeychainMirrorKeyStore`.
// That class is hardwired to a fixed 32-byte key (`KEY_BYTES`) with no delete
// method; a refresh token is a variable-length opaque string
// (`lf_refresh_...`), and sign-out (FR-007) needs to actually remove the
// stored credential, which `KeychainMirrorKeyStore` has no way to do. The
// senior design review (2026-09-11) caught this: the first draft of this
// feature's research.md described "extending" the existing class, which
// would not compile against what it actually supports.
import { execFileSync } from 'node:child_process';
import { KEYCHAIN_SERVICE } from './crypto';

/** Distinct from `mirror-encryption-key` — a different secret, same service. */
export const ORG_SESSION_ACCOUNT = 'org-session-refresh-token';

/** The interface `EdgeDaemon` depends on, so a test can inject
 * `InMemoryCredentialStore` in place of `KeychainCredentialStore` — the same
 * seam `MirrorKeyStore`/`KeychainMirrorKeyStore` already provide. */
export interface CredentialStore {
  read(): string | undefined;
  write(value: string): void;
  delete(): void;
}

/** Thrown when the Keychain cannot be reached at all (never for "not found"
 * — that is a normal, expected `undefined` return from `read()`). FAILS
 * CLOSED, matching `MirrorKeyUnavailableError`'s posture: a credential store
 * that cannot confirm a write happened must not claim it did. */
export class CredentialStoreUnavailableError extends Error {
  constructor(reason: string) {
    super(`Landfall Edge cannot access its local credential store: ${reason}`);
    this.name = 'CredentialStoreUnavailableError';
  }
}

/**
 * A variable-length secret store, macOS Keychain-backed via `/usr/bin/security`.
 *
 * NEVER A CONFIG FILE, matching `KeychainMirrorKeyStore`'s own reasoning: a
 * secret beside the process that holds it is not a secret. `execFileSync`
 * (never `exec`) so nothing passes through a shell.
 */
export class KeychainCredentialStore implements CredentialStore {
  constructor(
    private readonly service = KEYCHAIN_SERVICE,
    private readonly account = ORG_SESSION_ACCOUNT,
  ) {}

  /** Returns the stored value, or `undefined` if nothing is stored. */
  read(): string | undefined {
    try {
      const out = execFileSync(
        '/usr/bin/security',
        ['find-generic-password', '-s', this.service, '-a', this.account, '-w'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
      return out.length > 0 ? out : undefined;
    } catch {
      // `security` exits non-zero when the item does not exist — the normal
      // signed-out case, not an error.
      return undefined;
    }
  }

  /**
   * Store (or replace, `-U`) the value. Read back to confirm, same reasoning
   * as `KeychainMirrorKeyStore.getOrCreateKey()`: a keychain that accepts a
   * write and returns nothing leaves the daemon believing a session survives
   * a restart when it will not.
   */
  write(value: string): void {
    try {
      execFileSync(
        '/usr/bin/security',
        ['add-generic-password', '-s', this.service, '-a', this.account, '-w', value, '-U'],
        { stdio: 'ignore' },
      );
    } catch (error) {
      throw new CredentialStoreUnavailableError(
        `the macOS Keychain refused to store it (${error instanceof Error ? error.name : 'unknown'})`,
      );
    }
    const confirmed = this.read();
    if (confirmed !== value) {
      throw new CredentialStoreUnavailableError('the value read back did not match the value written');
    }
  }

  /**
   * Remove the stored value (sign-out, FR-007). Silent on "nothing to
   * delete" — matching `security`'s own idempotent-delete convention and
   * this codebase's RFC-7009-style sign-out discipline elsewhere
   * (`CliRefreshService.revokeByRefreshToken`).
   */
  delete(): void {
    try {
      execFileSync(
        '/usr/bin/security',
        ['delete-generic-password', '-s', this.service, '-a', this.account],
        { stdio: 'ignore' },
      );
    } catch {
      // Already absent, or the Keychain refused — either way, sign-out must
      // not throw and block the rest of the sign-out sequence (clearing the
      // in-memory token, revoking server-side). A credential that fails to
      // delete here still gets its server-side chain revoked by the caller
      // (org.signOut, T019), so it stops being usable even if this local
      // cleanup step is imperfect.
    }
  }
}

/**
 * An in-memory store for tests — never selected automatically in production,
 * matching `InMemoryMirrorKeyStore`'s own "nothing silently downgrades to
 * this" posture.
 */
export class InMemoryCredentialStore implements CredentialStore {
  private value?: string;
  read(): string | undefined {
    return this.value;
  }
  write(value: string): void {
    this.value = value;
  }
  delete(): void {
    this.value = undefined;
  }
}
