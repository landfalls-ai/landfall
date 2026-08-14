// session-refresh.controller.ts — feature 114. specs/114-web-session-refresh/.
//
// The web SPA's own silent-refresh endpoints. A thin, honestly-named sibling
// of `cli-refresh.controller.ts` — NOT a rename of it, and NOT the web app
// calling something literally named "cli-refresh" — but both routes delegate
// 100% of their logic to the SAME already-audited `CliRefreshService`: the
// underlying `CliRefreshChain` Prisma model has zero CLI-specific fields
// (research.md R2), so a second, byte-identical implementation would be
// exactly the kind of "second, parallel version of the same mechanism" this
// codebase's own conventions warn against elsewhere.
//
// Deliberately carries NO `SessionAuthGuard`, same reasoning as
// `cli-refresh.controller.ts`: refresh has to work precisely when the access
// token has already expired, and revoke has to work from a tab whose access
// token may ALSO have just expired (sign-out right as a session lapses must
// still durably end the refresh chain, not silently no-op behind a guard).
// The refresh token itself is the credential being presented.
//
// Mounted UNCONDITIONALLY in the same module `CliRefreshController` already
// lives in — this has nothing to do with `TENANT_IDP_ENABLED`.
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { authenticationRefused } from '../onboarding/session-auth.guard';
import { CliRefreshService } from './cli-refresh.service';

@Controller()
export class SessionRefreshController {
  constructor(private readonly refresh: CliRefreshService) {}

  // Same rate shape as cli-refresh: meant to be called repeatedly through a
  // session (that's the whole point of silent background refresh), not a
  // one-shot handoff.
  @Post('auth/session-refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async sessionRefresh(@Body() body: { refreshToken?: unknown }) {
    if (typeof body.refreshToken !== 'string' || body.refreshToken.length === 0) {
      throw authenticationRefused();
    }
    const result = await this.refresh.refresh(body.refreshToken);
    // FR-006: every refusal reason — malformed, unknown, expired, reused,
    // org-revoked — collapses to the SAME uniform shape here. The specific
    // cause lives only in the audit record, mirroring cli-refresh's own
    // FR-011 discipline.
    if (!result) throw authenticationRefused();
    return result;
  }

  /**
   * The web app's own sign-out calls this before clearing its local tokens,
   * so a stray copy of the refresh token elsewhere (another tab, a second
   * device that shared the same session) can't keep silently refreshing
   * after an explicit sign-out (FR-007). Mirrors `cli-logout`'s exact shape —
   * that endpoint was confirmed, by reading the source, to already be fully
   * generic (revoke-by-refresh-token, no CLI-specific logic), so this is a
   * second thin adapter over the same `revokeByRefreshToken`, not new logic.
   */
  @Post('auth/session-revoke')
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async sessionRevoke(@Body() body: { refreshToken?: unknown }): Promise<void> {
    if (typeof body.refreshToken !== 'string' || body.refreshToken.length === 0) {
      // Silent, matching cli-logout's own RFC-7009-style convention — no
      // distinguishing detail for malformed vs. unknown vs. already-revoked.
      return;
    }
    await this.refresh.revokeByRefreshToken(body.refreshToken);
  }
}
