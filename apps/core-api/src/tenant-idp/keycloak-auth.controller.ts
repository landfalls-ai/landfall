// keycloak-auth.controller.ts — feature 045, US1 / FR-015 / FR-022.
//
// The browser round trip for Landfall's OWN personnel. Under `/o/:slug/auth/…`
// and NOT `/auth/…`, for the Caddy reason spelled out in
// `org-signin.controller.ts`. In particular `/o/landfall/auth/keycloak/start`
// cannot be confused with Keycloak's own `/auth/realms/*`.

import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AppConfigService } from '@landfall/config';
import { safeReturnTo } from '@landfall/tenant-idp';
import { KeycloakAuthService } from './keycloak-auth.service';

/** The structural slice of the HTTP response used here — mirrors `tenant-auth.controller.ts`. */
interface HttpResponse {
  redirect(status: number, url: string): void;
}

@Controller()
export class KeycloakAuthController {
  constructor(
    private readonly auth: KeycloakAuthService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Begin. The branch is re-resolved inside the service (FR-005); a
   * non-internal organization, an unknown slug, and an environment with no
   * Keycloak all produce the same generic 404.
   */
  @Get('o/:slug/auth/keycloak/start')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async start(
    @Param('slug') slug: string,
    @Query('returnTo') returnTo: string | undefined,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const { redirectUrl } = await this.auth.start({ slug, returnTo });
    res.redirect(302, redirectUrl);
  }

  /**
   * Complete, landing on 043's existing `/auth/sso/complete` page — the same
   * landing the tenant-OIDC branch uses, so there is one place in the web app
   * that takes a session out of a URL and strips it from the address bar.
   *
   * A failed or cancelled authentication at Keycloak comes back without a
   * usable `code`, and the service refuses. Rather than surfacing a raw error,
   * the browser is sent back to the picker with a flag the UI turns into a
   * plain sentence (spec, Edge Cases: "not a dead end or a raw callback
   * error").
   */
  @Get('o/:slug/auth/keycloak/callback')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async callback(
    @Param('slug') slug: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const web = this.config.webBaseUrl.replace(/\/$/, '');
    let result;
    try {
      result = await this.auth.callback({ slug, code, state });
    } catch {
      // Deliberately reason-free: the audit record holds why.
      res.redirect(302, `${web}/?signin=unavailable`);
      return;
    }

    const target = new URL(`${web}/auth/sso/complete`);
    target.searchParams.set('token', result.accessToken);
    target.searchParams.set('org', result.organizationSlug);
    target.searchParams.set('returnTo', safeReturnTo(result.returnTo));
    res.redirect(302, target.toString());
  }
}
