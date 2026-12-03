import { ConflictException, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import type { Membership, User, VerifyResult } from '@landfall/contracts';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { NATIVE_ISSUER, recordUserIdentity } from '../tenant-idp/identity-dual-write';
import { OrgSignInService } from '../tenant-idp/org-signin.service';
import { CliRefreshService } from '../tenant-idp/cli-refresh.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { allowsPassword } from '@landfall/auth';
import { AnalyticsService } from '../analytics/analytics.service';
import { EmailVerificationService } from './email-verification.service';
import { sanitizeCampaign, type CampaignCodes } from '@landfall/product-analytics';

/**
 * A hash of a value nobody will ever submit, verified on every unknown-email
 * login attempt so the response takes the same shape of time as a real
 * wrong-password attempt — argon2.verify is the expensive step here, and
 * skipping it for unknown emails would let a timing side-channel confirm
 * account existence even though the response body itself is identical (FR-004).
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/**
 * Native email+password auth (feature 037, US1/US2). Email is the sole login
 * identifier (User.email, already unique + citext) — no separate username.
 * Sessions are issued via the shared SessionIssuer so a password-authenticated
 * session is byte-identical in shape to a magic-link-authenticated one.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionIssuer: SessionIssuer,
    private readonly branches: OrgSignInService,
    private readonly organizations: OrganizationsService,
    private readonly analytics: AnalyticsService,
    private readonly cliRefresh: CliRefreshService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the service without it.
    @Optional() private readonly emailVerification?: EmailVerificationService,
  ) {}

  /**
   * Registers a new native account. An email that already has an account of
   * ANY kind is refused with the same 409, so the response does not reveal
   * whether the prior account was password-, invitation-, SCIM-, IdP- or
   * magic-link-created (FR-002).
   *
   * Security (2026-10-10): this used to "claim" a password on an existing
   * passwordless account and return a session for it. Nothing here proves the
   * caller owns the email, so anyone who knew an invitee's or provisioned
   * user's address could set its password and sign in as them. An existing
   * account never gets a credential or a session from this route; the
   * legitimate first-password paths are password reset and invitation accept.
   *
   * `campaign` (paid-test measurement, 2026-10-06) is the raw, untrusted value
   * the browser sent: the campaign codes its visit arrived with. It is
   * validated again here (`sanitizeCampaign`: the five campaign keys only,
   * values of 1 to 64 lowercase letters, digits, dots, dashes or underscores,
   * everything else dropped) and stored with the account in
   * `users.signup_campaign`. Whatever is stored is stamped on
   * `signup.completed` here and on `org.created` when this person creates an
   * organization, which ties a paid click to an account with events no ad
   * blocker can drop. Nothing about it can fail the registration.
   */
  async register(email: string, password: string, campaign?: unknown): Promise<VerifyResult> {
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const submittedCampaign = sanitizeCampaign(campaign);

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      this.analytics.capture(null, 'signup.failed', {
        method: 'password',
        reason: 'email_taken',
      });
      throw new ConflictException('An account with this email is already registered');
    }

    const nativeSubject = `native:${randomUUID()}`;
    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        keycloakSub: nativeSubject,
        ...(submittedCampaign ? { signupCampaign: submittedCampaign } : {}),
      },
    });

    // Feature 043 dual-write: the column above stays the authority through
    // slices 1-2, and this row becomes it at the read flip.
    await recordUserIdentity(this.prisma, {
      userId: user.id,
      provider: 'native',
      issuer: NATIVE_ISSUER,
      subject: nativeSubject,
      email: user.email,
      emailVerified: user.emailVerified,
    });

    // Feature 102 (US2). Emitted here rather than from the registration form,
    // because there is more than one way to become registered: this same
    // account creation also happens behind an accepted invitation, and the form
    // that had the browser-side call could not see that path. That is exactly
    // how every invitation-based registration went uncounted for weeks.
    //
    // The campaign codes on the event are the ones stored with the account,
    // the same ones `org.created` will carry.
    const accountCampaign: CampaignCodes = submittedCampaign ?? {};
    this.analytics.capture(user.id, 'signup.completed', { method: 'password', ...accountCampaign });

    // specs/20261010-cost-guardrails: send the confirmation link. Best effort, it never fails a registration.
    if (!user.emailVerified) void this.emailVerification?.send(user.id, user.email);

    return this.sessionResult(user.id, user.email, user.emailVerified);
  }

  /**
   * Sets the FIRST password on the caller's OWN account — the legitimate
   * replacement for the "claim" branch `register()` used to allow until
   * 2026-10-10 (see that method's header). The caller is identified by
   * `userId`, resolved by the controller from an already-verified session
   * token, not by a submitted email: holding that session is the proof of
   * ownership `register()` never had.
   *
   * Scoped to "set", not "change": a password already on the account refuses
   * with 409 rather than overwriting it, so this route can never become a
   * silent change-password path for an account that already has one — that
   * would need its own confirm-current-password flow, which this is not.
   */
  async setInitialPassword(userId: string, password: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Invalid session');
    if (user.passwordHash) {
      throw new ConflictException('This account already has a password');
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  }

  /**
   * Verifies email + password and issues a session. Always returns the same
   * generic failure for "unknown email", "no password set" (e.g. a
   * magic-link-only account), and "wrong password" — never confirms or denies
   * whether a given email is registered (FR-004).
   *
   * ── Feature 045: the optional `orgSlug` ────────────────────────────────
   * When the caller names the organization they are signing in to (which the
   * org-first screen always does), two things change and NOTHING else does:
   *
   *   1. The branch is RE-RESOLVED server-side, here, at the moment of use
   *      (FR-005). If `resolveAuthBranch` does not offer this organization a
   *      password branch — it requires SSO, or it is Landfall-internal — the
   *      request is refused with the SAME body a wrong password produces. A
   *      distinct message would be a new oracle, and it would tell an
   *      unauthenticated caller which check they tripped.
   *
   *      Note there is no owner break-glass here, and that is deliberate: the
   *      resolution runs with NO `userId`, because at this point in the request
   *      nobody is authenticated. FR-006 records the operator's decision that
   *      recovery is operator-assisted rather than self-service, so an
   *      `sso_required` organization genuinely has no password path from this
   *      screen.
   *
   *   2. The minted session is PINNED to that organization (`amr:'pwd'`,
   *      `tid`, `sgen`) — the same pin 043 already mints for tenant-OIDC and
   *      already asserts on every REST route and WebSocket handshake. That is
   *      what makes "a valid session goes straight into its organization"
   *      (FR-023) answerable from the session rather than from browser storage.
   *
   * With `orgSlug` ABSENT the behaviour is byte-for-byte what it was: an
   * unpinned native session, spanning every organization the person belongs to
   * (FR-020, FR-021, SC-010). An `orgSlug` naming an organization that does not
   * exist is treated as absent, so an unknown slug is not distinguishable here
   * either.
   */
  async login(email: string, password: string, orgSlug?: string): Promise<VerifyResult> {
    // Resolved BEFORE the credential check so an org that offers no password
    // branch costs the same work whether or not the password was right.
    const pin = orgSlug ? await this.resolvePin(orgSlug) : undefined;

    // Feature 102 (US1). Sign-in was previously unrecorded ANYWHERE, so "how
    // many people try to sign in, and how many fail" could not be answered at
    // all — and a failed sign-in is the loudest churn signal this product has.
    //
    // It is recorded HERE and not in the form because feature 045 deliberately
    // makes an unknown organization byte-identical to a wrong password: the
    // browser is not told which happened, so it could only ever have reported
    // "rejected". The server knows, and the reason below NEVER reaches the
    // response — it exists only in analytics.
    this.analytics.capture(null, 'signin.attempted', { method: 'password' });

    const user = await this.prisma.user.findUnique({ where: { email } });

    const valid = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password).catch(() => false);
    if (!user?.passwordHash || !valid || pin === 'refused') {
      // Derived only from values already in hand, so this adds no query and no
      // timing signal. Recorded anonymously even when the account exists: this
      // request proved nothing about who is at the keyboard, and attributing a
      // failure to a person on the strength of a typed email address would be
      // attributing an authentication event to someone who did not authenticate.
      this.analytics.capture(null, 'signin.failed', {
        method: 'password',
        reason:
          pin === 'refused'
            ? 'sso_required'
            : orgSlug && pin === undefined
              ? 'unknown_organization'
              : 'invalid_credentials',
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    this.analytics.capture(user.id, 'signin.succeeded', { method: 'password' });

    // No organization was named — the ordinary case now that sign-in asks for
    // a credential rather than "which organization?" first. If this person
    // belongs to exactly one organization, pin the session to it here, so they
    // land in it directly instead of being handed a picker with one row on it.
    //
    // Deliberately only for exactly one: with several, the session stays
    // unpinned and spanning (the pre-existing behaviour) and the caller picks.
    // With none, it also stays unpinned — that person is on their way to
    // creating their first organization.
    //
    // This resolves AFTER the credential check, unlike `resolvePin` above,
    // because it is keyed on the authenticated user rather than on
    // caller-supplied input: there is no unauthenticated observer whose timing
    // it could inform.
    const effectivePin = pin ?? (await this.soleMembershipPin(user.id));

    return this.sessionResult(user.id, user.email, user.emailVerified, effectivePin);
  }

  /**
   * The organization to pin to when the caller named none and belongs to
   * exactly one; `undefined` for zero or several.
   *
   * Best-effort: a failure here costs the pin, not the sign-in — an unpinned
   * session still works, it just cannot answer "which organization" from the
   * token alone.
   */
  private async soleMembershipPin(
    userId: string,
  ): Promise<{ tid: string; sgen: number } | undefined> {
    try {
      const organizations = await this.organizations.listForUser(userId);
      if (organizations.length !== 1) return undefined;
      const { resolution: _resolution, organization } = await this.branches.resolveBranch(
        organizations[0].slug,
      );
      if (!organization) return undefined;
      return { tid: organization.id, sgen: organization.sessionGeneration };
    } catch {
      return undefined;
    }
  }

  /**
   * `'refused'` when the organization exists but its branch excludes password;
   * `undefined` when there is nothing to pin to (an unknown slug — treated
   * exactly like an absent one, so it discloses nothing).
   */
  private async resolvePin(
    slug: string,
  ): Promise<{ tid: string; sgen: number } | 'refused' | undefined> {
    const { resolution, organization } = await this.branches.resolveBranch(slug);
    if (!organization) return undefined;
    if (!allowsPassword(resolution)) return 'refused';
    return { tid: organization.id, sgen: organization.sessionGeneration };
  }

  /**
   * Issue #306 — mints a session for an EXISTING user by email with no
   * password check of any kind, for the dev-only automated UX-audit routine.
   * Callable only from `DevServiceLoginController`, which is itself mounted
   * only when `DEV_SERVICE_LOGIN_ENABLED=true` and never in production — this
   * method has no gate of its own, deliberately, because it reuses the exact
   * session-issuing path `login()` and `register()` already use so a
   * service-minted session is byte-identical in shape to a password-minted
   * one (no second session format).
   *
   * Returns `null` for an unknown email rather than throwing, so the caller
   * can fold it into the same generic rejection every other failure mode in
   * that guard/controller produces (unknown email is not distinguishable from
   * a bad token or a non-allow-listed email).
   */
  async devServiceSession(email: string): Promise<VerifyResult | null> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return null;
    return this.sessionResult(user.id, user.email, user.emailVerified);
  }

  private async sessionResult(
    userId: string,
    email: string,
    emailVerified: boolean,
    pin?: { tid: string; sgen: number },
  ): Promise<VerifyResult> {
    // Cross-tenant by nature (one user, any number of tenants) — see
    // `OrganizationsService.listMembershipsForUser`'s own header for why this
    // cannot be a bare `membership.findMany({ where: { userId } })` under
    // `landfall_app` (issue #1308; verified live 2026-08-10 as an empty
    // `memberships` on an otherwise-correct, correctly-pinned login response).
    const membershipDtos: Membership[] = await this.organizations.listMembershipsForUser(userId);
    const accessToken = await this.sessionIssuer.signSession(
      userId,
      email,
      pin ? { amr: 'pwd', tid: pin.tid, sgen: pin.sgen } : {},
    );
    // feature 114: mint a refresh token alongside the access token, exactly
    // mirroring `mintCliSession`'s own shape (spec 104) — this is what lets
    // the web SPA silently renew instead of forcing re-authentication once an
    // hour. Covers register(), login(), and devServiceSession() in one place,
    // since all three funnel through this helper.
    const { refreshToken } = await this.cliRefresh.mint({
      userId,
      tenantId: pin?.tid,
      amr: pin ? 'pwd' : undefined,
      sgen: pin?.sgen,
    });

    const userDto: User = { id: userId, email, emailVerified };

    return { accessToken, refreshToken, user: userDto, memberships: membershipDtos };
  }
}
