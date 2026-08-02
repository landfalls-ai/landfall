// org-signin.controller.ts — feature 045, FR-001 / FR-008 / FR-009 / FR-010.
//
// ⚠️ ROUTE PLACEMENT IS A SECURITY PROPERTY HERE, NOT A STYLE CHOICE.
//
// Caddy proxies FOUR prefixes to Keycloak: `/auth/realms/*`, `/auth/admin/*`,
// `/auth/resources/*`, `/auth/js/*`. A blanket `/auth/*` rule previously
// swallowed core-api's own `/auth/login` and broke native sign-in for every
// organization. Every route this feature adds that carries an org slug lives
// under `/o/:slug/auth/…`, which core-api already owns outright — one careless
// Caddy edit away is not a place to put the sign-in path.
//
// ⚠️ AND IT IS UNAUTHENTICATED BY NECESSITY.
//
// The caller has not signed in and cannot, until they know how. So: throttled
// per source, `200` for every input including a slug that names nothing, and a
// body that carries the authentication METHODS and nothing else — no
// organization name, no id, no provider name, no issuer (FR-008).

import { Controller, Get, Param } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { OrgAuthMethodsView } from '@landfall/contracts';
import { OrgSignInService } from './org-signin.service';

@Controller()
export class OrgSignInController {
  constructor(private readonly signIn: OrgSignInService) {}

  /**
   * How does this organization authenticate?
   *
   * ALWAYS `200`. A slug that does not exist returns the SAME body as a
   * password-branch organization and costs the same two queries (FR-009,
   * SC-011) — a 404 here, or a short-circuit that skipped a query, would be the
   * enumeration oracle this endpoint is shaped to avoid.
   *
   * The throttle is the same order as 043's `/auth/discover` (20/min) and sits
   * between `/auth/login` (10/min) and nothing at all (FR-010).
   */
  @Get('o/:slug/auth/methods')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  methods(@Param('slug') slug: string): Promise<OrgAuthMethodsView> {
    return this.signIn.methodsFor(slug);
  }
}
