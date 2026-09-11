// edge-refresh.controller.ts — specs/20260911-153730-org-signin-dashboard.
//
// Landfall Edge's own silent-refresh/revoke endpoints. A thin, honestly-named
// sibling of `cli-refresh.controller.ts` and `session-refresh.controller.ts`
// — NOT a rename of either, but all three delegate 100% of their logic to
// the SAME already-audited `CliRefreshService`: the underlying
// `CliRefreshChain` Prisma model has zero CLI-specific or web-specific
// fields (research.md R2), so a third, byte-identical implementation would
// be exactly the kind of "second, parallel version of the same mechanism"
// this codebase's own conventions warn against elsewhere.
//
// Deliberately carries NO `SessionAuthGuard`, same reasoning as its two
// siblings: refresh has to work precisely when the access token has already
// expired, and sign-out has to work even if the daemon's access token has
// also just lapsed. The refresh token itself is the credential.
//
// Mounted UNCONDITIONALLY in the same module `CliRefreshController` and
// `SessionRefreshController` already live in — this has nothing to do with
// `TENANT_IDP_ENABLED`.
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { authenticationRefused } from '../onboarding/session-auth.guard';
import { CliRefreshService } from './cli-refresh.service';

@Controller()
export class EdgeRefreshController {
  constructor(private readonly refresh: CliRefreshService) {}

  // Same rate shape as cli-refresh/session-refresh: meant to be called
  // repeatedly through a long-lived daemon session (the daemon's own
  // background refresh timer, research.md R2), not a one-shot handoff.
  @Post('auth/edge-refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async edgeRefresh(@Body() body: { refreshToken?: unknown }) {
    if (typeof body.refreshToken !== 'string' || body.refreshToken.length === 0) {
      throw authenticationRefused();
    }
    const result = await this.refresh.refresh(body.refreshToken);
    // FR-011: every refusal reason — malformed, unknown, expired, reused,
    // org-revoked — collapses to the SAME uniform shape here. The specific
    // cause lives only in the audit record, mirroring the other two
    // siblings' discipline.
    if (!result) throw authenticationRefused();
    return result;
  }

  /**
   * The daemon calls this before deleting its Keychain-held refresh token on
   * an explicit sign-out (FR-007, data-model.md §1), so a stray copy of the
   * token elsewhere can't keep silently refreshing after the user signed out
   * on this machine. Mirrors `cli-logout`/`session-revoke`'s exact shape —
   * both already confirmed, by reading the source, to be fully generic
   * (revoke-by-refresh-token, no client-specific logic), so this is a third
   * thin adapter over the same `revokeByRefreshToken`, not new logic.
   */
  @Post('auth/edge-logout')
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async edgeLogout(@Body() body: { refreshToken?: unknown }): Promise<void> {
    if (typeof body.refreshToken !== 'string' || body.refreshToken.length === 0) {
      // Silent, matching cli-logout/session-revoke's own RFC-7009-style
      // convention — no distinguishing detail for malformed vs. unknown vs.
      // already-revoked.
      return;
    }
    await this.refresh.revokeByRefreshToken(body.refreshToken);
  }
}
