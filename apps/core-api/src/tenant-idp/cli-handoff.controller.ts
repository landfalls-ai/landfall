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
import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { TenantAuthService } from './tenant-auth.service';

@Controller()
export class CliHandoffController {
  constructor(
    private readonly auth: TenantAuthService,
    private readonly me: MeService,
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
    @Body() body: { port?: unknown; orgSlug?: unknown },
    @Req() req: SessionRequest,
  ) {
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    return this.auth.mintCliSession({
      userId: userId ?? req.user!.sub,
      email: req.user!.email,
      orgSlug: typeof body.orgSlug === 'string' ? body.orgSlug : undefined,
      port: body.port,
      inheritedTid: req.user!.tid,
      inheritedAmr: req.user!.amr,
    });
  }
}
