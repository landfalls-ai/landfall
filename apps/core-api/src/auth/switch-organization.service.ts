// switch-organization.service.ts — feature 045, FR-025 / SC-014.
//
// ── Why this exists at all ────────────────────────────────────────────────
// The organization pin is one-per-session. A person who belongs to several
// therefore cannot be in two at once, and changing organization means obtaining
// a DIFFERENTLY-PINNED session. FR-025 requires that to be reachable without
// making them sign out and back in — and requires that it not weaken the pin.
//
// Those two requirements pull against each other, and the resolution is that
// this is a RE-MINT, not a relaxation:
//
//   • The old session is never modified. It stays valid, and stays valid ONLY
//     for its own organization. That is the property SC-014 checks.
//   • The new session is pinned to the target. Nothing unpinned is ever issued
//     here — an unpinned session would be the privilege widening FR-025
//     forbids, dressed up as convenience.
//   • A re-mint happens ONLY where it grants exactly what a fresh sign-in would
//     have granted: the person holds an active membership in the target, they
//     authenticated by password, and the target's branch offers password.
//     Anywhere else, the browser is told to authenticate through the target's
//     own branch instead. A password-authenticated person must not walk into an
//     SSO-required or Landfall-internal organization by asking for it.
//
// Every refusal is 043's uniform `401 { error: 'authentication_failed' }`.
// "You are not a member of that organization" would be a membership oracle on
// an endpoint anyone with a session can reach.

import { Injectable } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { allowsPassword, type AuthMethod } from '@landfall/auth';
import type { SwitchOrganizationView } from '@landfall/contracts';
import { authenticationRefused } from '../onboarding/session-auth.guard';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { OrgSignInService } from '../tenant-idp/org-signin.service';
import { CliRefreshService } from '../tenant-idp/cli-refresh.service';

@Injectable()
export class SwitchOrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionIssuer,
    private readonly branches: OrgSignInService,
    private readonly cliRefresh: CliRefreshService,
  ) {}

  async switchTo(params: {
    userId: string;
    email: string;
    slug: string;
    /** The CURRENT session's `amr`. Absent for a legacy unpinned native session. */
    amr?: AuthMethod;
  }): Promise<SwitchOrganizationView> {
    const { resolution, organization } = await this.branches.resolveBranch(
      params.slug,
      params.userId,
    );
    // An unknown organization and a non-member are the same refusal, so this
    // endpoint cannot be used to test whether an organization exists.
    if (!organization) throw authenticationRefused();

    const membership = await this.prisma.membership.findUnique({
      where: { tenantId_userId: { tenantId: organization.id, userId: params.userId } },
      select: { status: true },
    });
    if (membership?.status !== 'active') throw authenticationRefused();

    // A re-mint is only ever a lateral move: same authentication method, and a
    // target that accepts it. `undefined` amr is a legacy native session, which
    // was password-authenticated by construction.
    const authenticatedByPassword = params.amr === undefined || params.amr === 'pwd';
    if (authenticatedByPassword && allowsPassword(resolution)) {
      const accessToken = await this.sessions.signSession(params.userId, params.email, {
        amr: 'pwd',
        tid: organization.id,
        sgen: organization.sessionGeneration,
      });
      // feature 114: the re-minted session is a fresh session like any other
      // — it gets its own fresh refresh chain, same as a brand-new sign-in.
      const { refreshToken } = await this.cliRefresh.mint({
        userId: params.userId,
        tenantId: organization.id,
        amr: 'pwd',
        sgen: organization.sessionGeneration,
      });
      return { accessToken, refreshToken, orgSlug: organization.slug };
    }

    // Otherwise: go and authenticate there, through whatever branch that
    // organization actually uses. `startUrl` is omitted when the resolver
    // offers nothing at all — sign-in is unavailable for that organization, and
    // the UI says so rather than inventing a destination (FR-003).
    const sso = OrgSignInService.startUrlOf(resolution);
    const keycloak = resolution.branches.some((b) => b.kind === 'keycloak')
      ? this.branches.keycloakStartUrl(organization.slug)
      : undefined;
    const startUrl = sso ?? keycloak;

    return {
      accessToken: null,
      orgSlug: organization.slug,
      ...(startUrl ? { startUrl } : {}),
    };
  }
}
