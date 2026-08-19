// github-installation.controller.ts — the GitHub App install/callback flow
// (feature 20260818, T013, research D2).
//
// TWO ROUTES, TWO DIFFERENT SHAPES OF "WHO IS THIS FOR":
//
//   1. `GET /o/:slug/integrations/github/install-url` — admin-guarded exactly
//      like the rest of `IntegrationsController` (SessionAuthGuard +
//      PoliciesGuard + admin permission on :slug). Mints a short-lived,
//      HMAC-signed `state` binding this flow to `:slug`'s tenant, and returns
//      the GitHub App install URL carrying it. The frontend navigates the
//      browser there — this is a redirect flow, not a fetch, so the endpoint
//      returns the URL for the caller to navigate to rather than issuing the
//      302 itself (keeps this testable without a real browser redirect).
//
//   2. `GET /o/callback/github/install` — NOT slug-scoped, because GitHub's
//      App-level "Setup URL" is ONE fixed URL, platform-wide (the same reason
//      the webhook has one fixed URL — research D8(a)). This route is reached
//      by GitHub redirecting the admin's own browser back — a plain top-level
//      GET navigation, which CANNOT carry this app's session credential:
//      SessionAuthGuard reads only an `Authorization: Bearer` header
//      (session-auth.guard.ts's `extractBearerToken`), which browsers never
//      attach to a navigation, only to a `fetch`/`XHR` call the app's own JS
//      makes. A real earlier version of this file left `SessionAuthGuard` on
//      this route anyway, on the wrong assumption that a same-origin
//      top-level navigation would carry a session cookie — this app has no
//      cookie-based session at all, so the guard was unconditionally
//      unsatisfiable here, discovered live testing this feature's own
//      shipped flow. DELIBERATELY UNGUARDED now, matching the standard OAuth-
//      callback shape every other such flow in this codebase already uses
//      (tenant-auth.controller.ts's SSO callback is the same shape): the
//      signed `state` IS the authorization proof, not a second, redundant
//      session check. `state`'s signature can only have been minted by
//      `installUrl` above, which IS admin-gated — forging it requires
//      `authSessionSecret`, not a browser session.
//
// `installationId` is written ONLY here, from this verified callback — never
// accepted from a client-supplied config body (data-model.md §1's validation
// rule, closing the isolation-surface gap research D2 identifies).

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsService } from './integrations.service';
import { GithubRepoMappingService } from './github-repo-mapping.service';

/** How long a mint-to-callback round trip is allowed to take. A GitHub App
 * install is a synchronous, single browser flow — a human clicking through
 * GitHub's own install/repo-selection screens takes well under this. */
const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * The minimal structural slice of the HTTP response this controller uses, so
 * the file carries no direct `express` type dependency — mirrors
 * `tenant-auth.controller.ts`'s own `HttpResponse` interface exactly (the
 * closest analog: another OAuth-style callback that redirects the browser
 * back into the web app rather than returning JSON to it).
 */
interface HttpResponse {
  redirect(status: number, url: string): void;
}

/** Signs `state` as `tenantId.slugB64.nonce.exp.hmac`, base64url-encoded —
 * stateless (no DB row, no cache), so there is nothing to clean up and
 * nothing that can leak across instances. `slug` rides along ONLY so the
 * callback can redirect the browser back to the right organization's
 * Integrations page — it is not part of the authorization decision (that is
 * `tenantId` plus the HMAC alone) and a rename between mint and callback
 * (a ≤10-minute window) would at worst show a stale slug in the redirect
 * URL, never a wrong tenant. base64url-encoded because a slug's own
 * character set is not this function's business to assume. Reuses
 * `AppConfigService.authSessionSecret`: this is a short-lived, single-purpose
 * CSRF/tenant-binding token, not a persistent credential family — the "must
 * be a distinct key" bar `mcpGateway`'s own config assertion enforces exists
 * for a materially different risk (a standing API-access credential), not
 * this. */
function signState(secret: string, tenantId: string, slug: string, nowMs: number): string {
  const nonce = randomBytes(16).toString('hex');
  const exp = nowMs + STATE_TTL_MS;
  const slugB64 = Buffer.from(slug, 'utf8').toString('base64url');
  const payload = `${tenantId}.${slugB64}.${nonce}.${exp}`;
  const sig = createHmac('sha256', secret).update(payload).digest('hex');
  return Buffer.from(`${payload}.${sig}`, 'utf8').toString('base64url');
}

/** Verifies `state`; returns the bound `{tenantId, slug}`, or `undefined` for
 * anything malformed, mis-signed, or expired. Fails closed on every branch. */
function verifyState(
  secret: string,
  state: string,
  nowMs: number,
): { tenantId: string; slug: string } | undefined {
  let decoded: string;
  try {
    decoded = Buffer.from(state, 'base64url').toString('utf8');
  } catch {
    return undefined;
  }
  const parts = decoded.split('.');
  if (parts.length !== 5) return undefined;
  const [tenantId, slugB64, nonce, expStr, sig] = parts;
  if (!tenantId || !slugB64 || !nonce || !expStr || !sig) return undefined;

  const expected = createHmac('sha256', secret).update(`${tenantId}.${slugB64}.${nonce}.${expStr}`).digest('hex');
  if (expected.length !== sig.length) return undefined;
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sig, 'hex'))) return undefined;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || nowMs > exp) return undefined;

  let slug: string;
  try {
    slug = Buffer.from(slugB64, 'base64url').toString('utf8');
  } catch {
    return undefined;
  }
  if (!slug) return undefined;
  return { tenantId, slug };
}

@Controller()
export class GithubInstallationController {
  constructor(
    private readonly config: AppConfigService,
    private readonly integrations: IntegrationsService,
    private readonly repoMapping: GithubRepoMappingService,
  ) {}

  @Get('o/:slug/integrations/github/install-url')
  @UseGuards(SessionAuthGuard, PoliciesGuard)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async installUrl(@Param('slug') slug: string): Promise<{ url: string }> {
    const app = this.config.githubApp;
    if (!app.enabled || !app.appSlug) {
      throw new BadRequestException('GitHub App is not configured on this platform');
    }
    // The tenant id, not the slug, is what `state` binds authorization
    // to — slugs can be renamed; the tenant id is the durable identity
    // `configure()` persists against, same reasoning
    // `TenantCredentialResolver`'s cache key uses. The slug rides along too,
    // for the callback's redirect target only (see `signState`'s own doc).
    const tenantId = await this.integrations.resolveTenantId(slug);
    const state = signState(this.config.authSessionSecret, tenantId, slug, Date.now());
    return {
      url: `https://github.com/apps/${encodeURIComponent(app.appSlug)}/installations/new?state=${encodeURIComponent(state)}`,
    };
  }

  @Get('o/callback/github/install')
  async callback(
    @Query('installation_id') installationId: string | undefined,
    @Query('setup_action') setupAction: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: HttpResponse,
  ): Promise<void> {
    if (!state) {
      throw new BadRequestException('missing state');
    }
    const verified = verifyState(this.config.authSessionSecret, state, Date.now());
    if (!verified) {
      // Deliberately generic, and deliberately NOT a redirect — an
      // expired/forged state has no organization it's safe to bounce back
      // to, and there is nothing tenant-identifying to leak here either way.
      throw new BadRequestException('invalid or expired state');
    }
    const { tenantId, slug } = verified;

    if (setupAction && setupAction !== 'install' && setupAction !== 'update') {
      // GitHub also sends this Setup URL redirect for `request` (a member
      // requesting an org owner approve the install) — nothing to configure
      // yet in that case.
      res.redirect(302, this.integrationsPageUrl(slug, 'pending'));
      return;
    }
    if (!installationId) {
      throw new BadRequestException('missing installation_id');
    }

    try {
      const orgLogin = await this.integrations.fetchInstallationOrgLogin(installationId);
      await this.integrations.configureGithubFromCallback(tenantId, {
        installationId,
        orgLogin,
      });
      res.redirect(302, this.integrationsPageUrl(slug, 'connected'));
      // Feature 20260818-202035 (US5, T033): fire-and-forget, AFTER the
      // redirect is issued — read-only, best-effort (GithubRepoMappingService
      // never throws to its caller), so a slow or failing mapping pass can
      // never delay or break the connection flow that just succeeded.
      void this.repoMapping.run(slug, tenantId);
    } catch {
      // A verified, legitimate admin still needs to land somewhere sensible
      // if GitHub's own installation lookup or the save itself fails (e.g. a
      // transient GitHub API error) — back to the same page, flagged, rather
      // than a raw error the browser renders as unstyled JSON.
      res.redirect(302, this.integrationsPageUrl(slug, 'error'));
    }
  }

  private integrationsPageUrl(slug: string, githubStatus: 'connected' | 'pending' | 'error'): string {
    const web = this.config.webBaseUrl.replace(/\/$/, '');
    const target = new URL(web);
    target.searchParams.set('slug', slug);
    target.searchParams.set('tab', 'integrations');
    target.searchParams.set('github', githubStatus);
    return target.toString();
  }
}
