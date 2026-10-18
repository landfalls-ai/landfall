// cli-handoff.controller.ts — feature 103, T008. Extracted out of
// `tenant-auth.controller.ts` (feature 043) for exactly one reason: this route
// must be reachable regardless of `TENANT_IDP_ENABLED`, and it used to live in
// the same controller as three routes that genuinely ARE tenant-IdP-federation
// only (`discover`/`start`/`callback`) — so it got swept into that flag's
// conditional mount in `tenant-idp.module.ts` by accident.
//
// The bug this fixes (2026-08-11): `POST /auth/cli-handoff` 404s whenever
// `TENANT_IDP_ENABLED` is unset (the default), so `landfall login` cannot
// complete on ANY deployment that hasn't explicitly turned tenant-IdP
// federation on — confirmed live against both `api.landfalls.ai` and
// `api-dev.landfalls.ai`. Nothing about this route depends on tenant-IdP
// federation: it mints a CLI-audience session from an ALREADY-AUTHENTICATED
// browser session, whatever branch that session came from (native password,
// tenant OIDC, or Keycloak) — see `contracts/auth-flows.md §5` and
// `apps/web/src/features/auth/CliAuthHandoff.tsx`'s own header for the full
// picture. `tenant-idp.module.ts` mounts this controller UNCONDITIONALLY,
// in the same block as `OrgSignInController`/`KeycloakAuthController`, for the
// identical reason those two are unconditional.
//
// Feature 105 (2026-08-11) adds `POST auth/cli-handoff/poll` alongside the
// original route: the browser's push to the CLI's loopback listener is
// unusable in Safari (see `CliHandoffGrant`'s doc comment), so `cliHandoff`
// now ALSO stores a redeemable grant (best-effort — its own response is
// unchanged either way) and the CLI can pick the result up over this new,
// ordinary HTTPS poll instead, entirely outside the browser. Deliberately a
// SEPARATE route from the original rather than a mode flag on it: this one
// takes no session (the CLI, not the browser, calls it, and holds only the
// nonce) — mixing that into a `SessionAuthGuard`-protected route would mean
// one route with two different authentication stories.
import { Body, Controller, HttpCode, HttpException, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { TenantAuthService } from './tenant-auth.service';
import { CliHandoffGrantService } from './cli-handoff-grant.service';
import { handoffClientOf } from './cli-handoff-client';

@Controller()
export class CliHandoffController {
  constructor(
    private readonly auth: TenantAuthService,
    private readonly me: MeService,
    private readonly grants: CliHandoffGrantService,
    private readonly analytics: AnalyticsService,
  ) {}

  /**
   * The CLI handoff (contracts/auth-flows.md §5). Authenticated: the browser
   * has already signed in through WHICHEVER branch this organization uses, and
   * this mints a CLI-audience session from that.
   */
  @Post('auth/cli-handoff')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async cliHandoff(
    @Body() body: { port?: unknown; orgSlug?: unknown; nonce?: unknown; client?: unknown },
    @Req() req: SessionRequest,
  ) {
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    const resolvedUserId = userId ?? req.user!.sub;
    const orgSlug = typeof body.orgSlug === 'string' ? body.orgSlug : undefined;

    const minted = await this.auth.mintCliSession({
      userId: resolvedUserId,
      email: req.user!.email,
      orgSlug,
      port: body.port,
      inheritedTid: req.user!.tid,
      inheritedAmr: req.user!.amr,
      // Wording only (cli-handoff-client.ts): it names the app in the audit row.
      client: handoffClientOf(body.client),
    });

    // 2026-08-17 analytics fix: `landfall login` is the CLI-adoption signal
    // and previously emitted nothing. One event per handoff, HERE and not in
    // the poll route below, push and poll are two pickup paths for the SAME
    // login, so emitting in both would double-count Safari users. No paired
    // `signin.attempted`: the credential attempt was the browser sign-in this
    // session came from, and that branch already counts it. A handoff that
    // fails is a server error, not a credential failure. Attributed via the
    // already-resolved account id; `userId` is null only when the subject
    // could not be resolved to an account, in which case anonymous is more
    // honest than pseudonymizing a non-account subject.
    this.analytics.capture(userId, 'signin.succeeded', { method: 'cli' });

    // Feature 105: store a redeemable grant alongside the push-flow response
    // above — best-effort, never throws, never changes what's returned here.
    if (typeof body.nonce === 'string' && body.nonce.length > 0) {
      await this.grants.store(body.nonce, {
        userId: resolvedUserId,
        email: req.user!.email,
        orgSlug: minted.orgSlug,
        inheritedTid: req.user!.tid,
        inheritedAmr: req.user!.amr,
      });
    }

    return minted;
  }

  /**
   * Feature 105. Public (the nonce IS the credential — same trust model as
   * an OAuth authorization-code exchange) and heavily rate-limited. Polled
   * by the CLI every ~1.5s; a "not yet" and "never existed" look identical
   * (404) — the CLI just keeps polling until its own overall timeout, and
   * there is no legitimate caller here who would benefit from telling those
   * apart.
   */
  @Post('auth/cli-handoff/poll')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async pollCliHandoff(@Body() body: { nonce?: unknown; client?: unknown }) {
    if (typeof body.nonce !== 'string' || body.nonce.length === 0) {
      throw new HttpException({ error: 'not_found' }, HttpStatus.NOT_FOUND);
    }
    const claims = await this.grants.redeem(body.nonce);
    if (!claims) {
      throw new HttpException({ error: 'not_found' }, HttpStatus.NOT_FOUND);
    }
    // A fresh mint — never the token stored anywhere — gives this polled
    // session its own full 1-hour clock, exactly as if it had come through
    // the push flow at this same moment.
    return this.auth.mintCliSession({
      userId: claims.userId,
      email: claims.email,
      orgSlug: claims.orgSlug ?? undefined,
      inheritedTid: claims.inheritedTid,
      inheritedAmr: claims.inheritedAmr,
      // The poller says which app it is; the grant row is not widened for a label.
      client: handoffClientOf(body.client),
    });
  }
}
