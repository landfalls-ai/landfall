// api-key-crypto.ts — feature 103, research.md R2/R3.
//
// The raw secret is 256 bits of `crypto.randomBytes` — high-entropy enough
// that a slow, memory-hard hash buys nothing (037's plan draws this exact
// line: argon2id is for LOW-entropy user-chosen passwords, a different threat
// model). Hashed with plain SHA-256, the same choice `ScimTokenGuard` and
// `McpAuthorizationCode.codeHash` already made for comparable high-entropy
// bearer credentials in this codebase — no new dependency.
//
// The `lf_key_` PREFIX is load-bearing, not decoration: it is what lets
// `SessionAuthGuard` recognize an API key and route to `verifyApiKey` BEFORE
// attempting JWT parsing (never a try/catch fallback — see
// `api-key-verifier.ts`), and it is a widely adopted convention (Stripe's
// `sk_live_`, GitHub's `ghp_`) that helps secret scanners and accidental-log
// leak detection recognize the string as sensitive.
import { createHash, randomBytes } from 'node:crypto';

/** Every API key this codebase issues starts with this — never remove or reuse it. */
export const API_KEY_PREFIX = 'lf_key_';

/** Mint a new raw API key. Never logged; the caller shows it to the user exactly once. */
export function generateApiKey(): string {
  return `${API_KEY_PREFIX}${randomBytes(32).toString('hex')}`;
}

/** SHA-256 hex digest of the full presented string (prefix included), matching what's stored. */
export function hashApiKey(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/** The last 4 characters, kept in plaintext purely so an owner can recognize a key in a list. */
export function lastFourOf(raw: string): string {
  return raw.slice(-4);
}
