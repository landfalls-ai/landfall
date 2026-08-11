// cli-refresh.controller.ts — feature 104, T011/T024. contracts/cli-refresh.md.
//
// Deliberately carries NO `SessionAuthGuard` (research.md R3): this has to
// work precisely when the access token has ALREADY expired — that is the
// entire point of refresh — so gating it behind a guard that verifies the
// (expired) access token would make refresh permanently self-defeating the
// moment it's actually needed. The refresh token itself is the credential,
// the same shape `McpTokenService`'s token endpoint already uses.
//
// Mounted UNCONDITIONALLY in `tenant-idp.module.ts`, same reasoning as
// `CliHandoffController` — this has nothing to do with `TENANT_IDP_ENABLED`.
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { authenticationRefused } from '../onboarding/session-auth.guard';
import { CliRefreshService } from './cli-refresh.service';

@Controller()
export class CliRefreshController {
  constructor(private readonly refresh: CliRefreshService) {}

  // Higher than cli-handoff's 10/60s: that route fires once per `landfall
  // login`, this one is meant to be called repeatedly through a session
  // (that's the whole point of silent background refresh) — matches
  // api-keys.controller.ts's limit for the same reason.
  @Post('auth/cli-refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async cliRefresh(@Body() body: { refreshToken?: unknown }) {
    if (typeof body.refreshToken !== 'string' || body.refreshToken.length === 0) {
      throw authenticationRefused();
    }
    const result = await this.refresh.refresh(body.refreshToken);
    // FR-011: every refusal reason — malformed, unknown, expired, reused,
    // org-revoked — collapses to the SAME uniform shape here. The specific
    // cause lives only in the audit record.
    if (!result) throw authenticationRefused();
    return result;
  }

  /**
   * RFC 7009-shaped revocation (contracts/cli-refresh.md). `landfall logout`
   * calls this before deleting its local credential file, so a stray copy of
   * the old file elsewhere can't keep refreshing after an explicit sign-out
   * (FR-008). There was no `POST /auth/logout` to extend for this — verified
   * by reading the source, not assumed: today `landfall logout` is a purely
   * local action with no server call at all.
   */
  @Post('auth/cli-logout')
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async cliLogout(@Body() body: { refreshToken?: unknown }): Promise<void> {
    if (typeof body.refreshToken !== 'string' || body.refreshToken.length === 0) {
      // Silent, matching RFC 7009's own convention (and
      // McpTokenService.revokeByRefreshToken's precedent) — no distinguishing
      // detail for a malformed vs. unknown vs. already-revoked token.
      return;
    }
    await this.refresh.revokeByRefreshToken(body.refreshToken);
  }
}
