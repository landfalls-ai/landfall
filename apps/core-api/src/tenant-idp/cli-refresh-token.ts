// cli-refresh-token.ts — feature 104, T004. research.md R1/R4.
//
// The raw token is 256 bits of `crypto.randomBytes`, hashed with plain
// SHA-256 at rest — the same choice `ScimTokenGuard`, `McpTokenService`
// (`hashToken`), and feature 103's `api-key-crypto.ts` already made for
// comparable high-entropy bearer credentials in this codebase. A fourth
// instance of the same three-line pattern, consistent with this codebase's
// existing per-feature convention rather than a forced shared extraction.
//
// The `lf_refresh_` PREFIX mirrors `McpTokenService.REFRESH_TOKEN_PREFIX`'s
// own convention (`lf_mcp_`) and feature 103's `lf_key_` — a recognizable,
// scanner-friendly marker, distinct per credential family so a leaked
// secret's own text says which system minted it.
import { createHash, randomBytes } from 'node:crypto';

export const CLI_REFRESH_TOKEN_PREFIX = 'lf_refresh_';

/** Mint a new raw CLI refresh token. Never logged. */
export function generateRefreshToken(): string {
  return `${CLI_REFRESH_TOKEN_PREFIX}${randomBytes(32).toString('hex')}`;
}

/** SHA-256 hex digest of the full presented string (prefix included). */
export function hashRefreshToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}
