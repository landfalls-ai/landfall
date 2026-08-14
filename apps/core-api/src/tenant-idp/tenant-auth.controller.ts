// tenant-auth.controller.ts — feature 043, tasks T042, T044, T050, T059.
// Contract: contracts/auth-flows.md.
//
// ⚠️ NOTE WHAT IS ABSENT FROM THIS FILE: there is no `EntitlementsGuard` and no
// `@RequiresEntitlement` anywhere on it, and there must never be.
//
// This is the SIGN-IN surface. Gating it on a plan would mean that when an
// organization's subscription lapsed, its people would stop being able to sign
// in — turning a silent billing event into a lockout, at whatever moment it
// happened to arrive. For an incident-response product that moment is
// statistically the worst one. The premium gate lives on the CONFIGURATION
// controllers instead, so a lapsed organization keeps working exactly as it did
// and simply cannot change anything until it upgrades (FR-059, FR-060).
//
// Feature 103, T008: the `/auth/cli-handoff` route that used to live here has
// moved to `cli-handoff.controller.ts`. Every route still in THIS file is
// genuinely tenant-IdP-federation-only (domain discovery, SSO start/callback)
// and stays behind `TENANT_IDP_ENABLED` in `tenant-idp.module.ts` — unlike the
// handoff route, these have nothing to authenticate when no tenant IdP exists.

import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AppConfigService } from '@landfall/config';
import { DiscoverIdpSchema, type DiscoverIdp } from '@landfall/contracts';
import { safeReturnTo } from '@landfall/tenant-idp';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { TenantAuthService } from './tenant-auth.service';

/**
 * The minimal structural slice of the HTTP response this controller uses, so
 * the file carries no direct `express` type dependency — mirroring
 * `artifacts.controller.ts`.
 */
interface HttpResponse {
  redirect(status: number, url: string): void;
  status(code: number): { json(body: unknown): void };
}

@Controller()
export class TenantAuthController {
  constructor(
    private readonly auth: TenantAuthService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Domain routing. Unauthenticated by necessity — the caller has not signed in
   * yet — so it is rate-limited per source and its responses are uniform.
   */
  @Post('auth/discover')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  discover(@Body(new ZodValidationPipe(DiscoverIdpSchema)) body: DiscoverIdp) {
    return this.auth.discover(body.email);
  }

  @Get('o/:slug/auth/sso/start')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async start(
    @Param('slug') slug: string,
    @Query('returnTo') returnTo: string | undefined,
    @Query('mode') mode: string | undefined,
    @Query('cliPort') cliPort: string | undefined,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const { redirectUrl } = await this.auth.start({ slug, returnTo, mode, cliPort });
    res.redirect(302, redirectUrl);
  }

  /**
   * The callback. Every refusal inside `TenantAuthService.callback` is the same
   * `401 { error: 'authentication_failed' }` (FR-029) — the specific reason
   * lives only in the audit record.
   */
  @Get('o/:slug/auth/sso/callback')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async callback(
    @Param('slug') slug: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const result = await this.auth.callback({ slug, code, state });

    if (result.mode === 'test') {
      // Display name and email only. NEVER the subject — that is recorded in
      // the audit entry, which is not a human-facing surface (024/031).
      res.status(200).json({
        ok: true,
        identity: result.identity,
        message: 'Test sign-in succeeded. You can now activate this provider.',
      });
      return;
    }

    if (result.mode === 'cli' && result.cliCallbackPort) {
      // The port was validated to 1024..65535 at start; the host is a literal.
      res.status(200).json({
        ok: true,
        accessToken: result.accessToken,
        orgSlug: result.organizationSlug,
        cliCallbackUrl: `http://127.0.0.1:${result.cliCallbackPort}/callback`,
      });
      return;
    }

    const web = this.config.webBaseUrl.replace(/\/$/, '');
    const target = new URL(`${web}/auth/sso/complete`);
    target.searchParams.set('token', result.accessToken);
    // feature 114: present for mode:'signin' only (see CallbackResult's own doc).
    if (result.refreshToken) target.searchParams.set('refreshToken', result.refreshToken);
    target.searchParams.set('org', result.organizationSlug);
    target.searchParams.set('returnTo', safeReturnTo(result.returnTo));
    res.redirect(302, target.toString());
  }
}
