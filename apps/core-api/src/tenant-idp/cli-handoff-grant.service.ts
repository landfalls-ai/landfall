// cli-handoff-grant.service.ts — feature 105, T0xx.
//
// The poll side of the CLI browser-handoff (see `CliHandoffGrant`'s own doc
// comment in schema.prisma for the full "why"). `store()` is called from
// `POST /auth/cli-handoff` alongside its existing (unchanged) push-flow
// response; `redeem()` backs the new `POST /auth/cli-handoff/poll` route.
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import type { AuthMethod } from '@landfall/auth';
import { createHash } from 'node:crypto';
import { errorMessage } from '../common/error-message';

/** Matches the CLI's own overall handoff timeout — this is a pending-handoff
 * window, not a session (contrast `CLI_REFRESH_TOKEN_TTL`'s 30 days). */
const GRANT_TTL_MS = 5 * 60_000;

/** SHA-256 hex digest — same at-rest treatment this codebase already gives
 * every comparable high-entropy bearer secret (`hashRefreshToken`,
 * `hashToken`). The nonce is minted by the CLI (`crypto.randomBytes(32)`,
 * per its own source), not here — this file only ever hashes what it's given. */
function hashNonce(nonce: string): string {
  return createHash('sha256').update(nonce).digest('hex');
}

export interface HandoffClaims {
  userId: string;
  email: string;
  orgSlug: string | null;
  inheritedTid?: string;
  inheritedAmr?: AuthMethod;
}

@Injectable()
export class CliHandoffGrantService {
  private readonly logger = new Logger(CliHandoffGrantService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Best-effort. Called from the SAME request that already mints and returns
   * the push-flow session — a failure here must never fail that request, since
   * the push flow (still the fast path in Chromium/Firefox) does not depend
   * on this row existing at all.
   */
  async store(nonce: string, claims: HandoffClaims): Promise<void> {
    try {
      await this.prisma.cliHandoffGrant.create({
        data: {
          nonceHash: hashNonce(nonce),
          userId: claims.userId,
          email: claims.email,
          orgSlug: claims.orgSlug,
          inheritedTid: claims.inheritedTid ?? null,
          inheritedAmr: claims.inheritedAmr ?? null,
          expiresAt: new Date(Date.now() + GRANT_TTL_MS),
        },
      });
    } catch (error) {
      // A duplicate nonce (a retried cli-handoff POST reusing the same URL)
      // hits the unique index and lands here too — harmless, the existing
      // row already covers the poll. Anything else is logged, not thrown:
      // the poll path degrading to "never resolves, CLI falls back to its
      // own timeout" is a strictly better failure than the push flow's
      // response failing over a side channel that isn't its job.
      this.logger.debug(
        `cli-handoff-grant store skipped: ${errorMessage(error)}`,
      );
    }
  }

  /**
   * Redeem a presented nonce. SINGLE USE is enforced by a CONDITIONAL UPDATE
   * on `consumedAt IS NULL` (mirrors `McpAuthorizationCode` exchange) so a
   * retried poll — a normal event; the CLI's own poll loop has no way to
   * know its previous request landed — cannot mint two sessions for one
   * grant. `null` covers "unknown", "expired", and "already consumed" alike
   * — the CLI's poll loop treats all three as "not yet" and keeps polling
   * until its own timeout; there is no caller here who would benefit from
   * (or is entitled to) the distinction.
   */
  async redeem(nonce: string): Promise<HandoffClaims | null> {
    const nonceHash = hashNonce(nonce);

    const consumed = await this.prisma.cliHandoffGrant.updateMany({
      where: { nonceHash, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) return null;

    const row = await this.prisma.cliHandoffGrant.findUnique({ where: { nonceHash } });
    if (!row) return null; // vanishingly unlikely mid-request race; treat as not-found

    return {
      userId: row.userId,
      email: row.email,
      orgSlug: row.orgSlug,
      inheritedTid: row.inheritedTid ?? undefined,
      inheritedAmr: (row.inheritedAmr as AuthMethod | null) ?? undefined,
    };
  }
}
