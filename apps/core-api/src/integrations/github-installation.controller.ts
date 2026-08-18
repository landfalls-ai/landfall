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
//      by GitHub redirecting the admin's own browser back, which still
//      carries the Landfall session cookie from step 1 (a same-origin,
//      top-level navigation), so it stays SessionAuthGuard-protected. The
//      TENANT comes from the verified `state`, not from any route param —
//      `state`'s signature is the proof this callback is legitimate for that
//      tenant; it was only ever minted by an admin-gated call in step 1.
//
// `installationId` is written ONLY here, from this verified callback — never
// accepted from a client-supplied config body (data-model.md §1's validation
// rule, closing the isolation-surface gap research D2 identifies).

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { IntegrationsService } from './integrations.service';

/** How long a mint-to-callback round trip is allowed to take. A GitHub App
 * install is a synchronous, single browser flow — a human clicking through
 * GitHub's own install/repo-selection screens takes well under this. */
const STATE_TTL_MS = 10 * 60 * 1000;

/** Signs `state` as `tenantId.nonce.exp.hmac`, base64url-encoded — stateless
 * (no DB row, no cache), so there is nothing to clean up and nothing that can
 * leak across instances. Reuses `AppConfigService.authSessionSecret`: this is
 * a short-lived, single-purpose CSRF/tenant-binding token, not a persistent
 * credential family — the "must be a distinct key" bar `mcpGateway`'s own
 * config assertion enforces exists for a materially different risk (a
 * standing API-access credential), not this. */
function signState(secret: string, tenantId: string, nowMs: number): string {
  const nonce = randomBytes(16).toString('hex');
  const exp = nowMs + STATE_TTL_MS;
  const payload = `${tenantId}.${nonce}.${exp}`;
  const sig = createHmac('sha256', secret).update(payload).digest('hex');
  return Buffer.from(`${payload}.${sig}`, 'utf8').toString('base64url');
}

/** Verifies `state`; returns the bound tenantId, or `undefined` for anything
 * malformed, mis-signed, or expired. Fails closed on every branch. */
function verifyState(secret: string, state: string, nowMs: number): string | undefined {
  let decoded: string;
  try {
    decoded = Buffer.from(state, 'base64url').toString('utf8');
  } catch {
    return undefined;
  }
  const parts = decoded.split('.');
  if (parts.length !== 4) return undefined;
  const [tenantId, nonce, expStr, sig] = parts;
  if (!tenantId || !nonce || !expStr || !sig) return undefined;

  const expected = createHmac('sha256', secret).update(`${tenantId}.${nonce}.${expStr}`).digest('hex');
  if (expected.length !== sig.length) return undefined;
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(sig, 'hex'))) return undefined;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || nowMs > exp) return undefined;
  return tenantId;
}

@Controller()
export class GithubInstallationController {
  constructor(
    private readonly config: AppConfigService,
    private readonly integrations: IntegrationsService,
  ) {}

  @Get('o/:slug/integrations/github/install-url')
  @UseGuards(SessionAuthGuard, PoliciesGuard)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async installUrl(@Param('slug') slug: string): Promise<{ url: string }> {
    const app = this.config.githubApp;
    if (!app.enabled || !app.appSlug) {
      throw new BadRequestException('GitHub App is not configured on this platform');
    }
    // The tenant id, not the slug, is what rides in `state` — slugs can be
    // renamed; the tenant id is the durable identity `configure()` persists
    // against, same reasoning `TenantCredentialResolver`'s cache key uses.
    const tenantId = await this.integrations.resolveTenantId(slug);
    const state = signState(this.config.authSessionSecret, tenantId, Date.now());
    return {
      url: `https://github.com/apps/${encodeURIComponent(app.appSlug)}/installations/new?state=${encodeURIComponent(state)}`,
    };
  }

  @Get('o/callback/github/install')
  @UseGuards(SessionAuthGuard)
  async callback(
    @Query('installation_id') installationId: string | undefined,
    @Query('setup_action') setupAction: string | undefined,
    @Query('state') state: string | undefined,
  ): Promise<{ status: string; integrationId?: 'github'; connectionId?: string }> {
    if (setupAction && setupAction !== 'install' && setupAction !== 'update') {
      // GitHub also sends this Setup URL redirect for `request` (a member
      // requesting an org owner approve the install) — nothing to configure
      // yet in that case.
      return { status: 'ignored', };
    }
    if (!installationId || !state) {
      throw new BadRequestException('missing installation_id or state');
    }
    const tenantId = verifyState(this.config.authSessionSecret, state, Date.now());
    if (!tenantId) {
      // Deliberately generic — an expired/forged state gets the same refusal
      // as a missing one; there is nothing tenant-identifying to leak here
      // either way.
      throw new BadRequestException('invalid or expired state');
    }

    const orgLogin = await this.integrations.fetchInstallationOrgLogin(installationId);
    const result = await this.integrations.configureGithubFromCallback(tenantId, {
      installationId,
      orgLogin,
    });
    return { status: 'connected', integrationId: 'github', connectionId: result.connectionId };
  }
}
