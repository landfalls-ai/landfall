import {
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
// specs/20261010-cost-guardrails: the per-organization cap on invitations sent in a day.
import { AiGuardrailsService } from '../ai-guardrails/ai-guardrails.service';
import {
  orgByTenantId,
  PrismaService,
  resolveInvitationByTokenHash,
  resolveTenantIdBySlug,
  withTenant,
} from '@landfall/persistence';
import { AUTHORIZER, orgObject, userSubject, type Authorizer } from '@landfall/auth';
import { CliRefreshService } from '../tenant-idp/cli-refresh.service';
import { AuditService } from '@landfall/observability';
import { OutboxService, type DomainEvent } from '@landfall/events';
import { resolveEntitlements, seatLimitReached } from '@landfall/entitlements';
import type {
  AcceptInvitation,
  CreateInvitation,
  Invitation,
  Membership,
  User,
  VerifyResult,
} from '@landfall/contracts';
import { LANDFALL_CONTACT_EMAIL } from '@landfall/contracts';
import { invitationAcceptedEmail, organizationInvitationEmail } from '@landfall/email-templates';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { MailerService } from '../onboarding/mailer.service';
import { LANDFALL_SESSION_ISSUER } from '../onboarding/session-auth.guard';
import { NATIVE_ISSUER, recordUserIdentity } from '../tenant-idp/identity-dual-write';
import { OrganizationsService } from '../organizations/organizations.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { ADMIN_ROLE_KEYS, requireOrgAdmin } from '../organizations/org-admin';
import { errorMessage } from '../common/error-message';

/** Invitations are valid for 7 days and single-use (FR-013). */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** The same TTL in days, for the email's "valid for N days" copy — derived
 * from the TTL above rather than restated next to it. */
const INVITE_TTL_DAYS = INVITE_TTL_MS / (24 * 60 * 60 * 1000);

/** Native Landfall session JWTs are short-lived (matches the onboarding flow). */
const SESSION_TTL = '1h';

/**
 * What an owner reads when an invitation would pass the plan's member limit
 * (HTTP 402). 2026-10-06 (operator decision, plan language D4): no plan, no
 * price and no upgrade are offered, because none can be bought; the operator
 * raises the limit by hand. The starter plan carries no limit at all now
 * (`plans-seed.service.ts`), so only a plan with an explicit `seatLimit`
 * reaches this. `libs/org-ui/src/api/invitations.ts` shows the same sentence
 * when the response carries no message of its own.
 */
export const MEMBER_LIMIT_REACHED_MESSAGE = `Your organization has reached its member limit. Write to ${LANDFALL_CONTACT_EMAIL} and we will raise it.`;


/** Shape of the persisted Invitation row plus its resolved role key. */
type InvitationWithRole = {
  id: string;
  email: string;
  status: string;
  expiresAt: Date;
  role: { key: string } | null;
};

/**
 * Teammate invitations (US3). Owners/admins invite by email + role; the invitee
 * accepts via a single-use link that upserts their native user, joins them to
 * the inviting tenant, and mints a scoped Landfall session JWT (same HS256 signing
 * as the onboarding magic-link flow).
 *
 * Seat limits are enforced inline here (active members + pending invites vs the
 * plan's `seatLimit`); the full entitlements library lands in US5/T055.
 */
@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: AppConfigService,
    @Inject(AUTHORIZER) private readonly authz: Authorizer,
    private readonly mailer: MailerService,
    private readonly organizations: OrganizationsService,
    private readonly analytics: AnalyticsService,
    private readonly cliRefresh: CliRefreshService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the service without it;
    // `ai-guardrails-wiring.spec.ts` proves it resolves in the real module graphs.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

  /**
   * Invites `email` to the org identified by `slug` with role `role`. Requires
   * the caller to be an active owner/admin (403 + denied audit otherwise), and
   * blocks when the tenant is at its plan seat limit (402). Creates a pending,
   * single-use, 7-day invitation, emails the accept link, and records an audit
   * entry + outbox event.
   */
  async invite(
    callerUserId: string,
    slug: string,
    dto: CreateInvitation,
  ): Promise<Invitation> {
    const tenantId = await this.resolveTenantId(slug);
    await this.requireAdmin(tenantId, callerUserId, 'invitation.sent');
    // specs/20261010-cost-guardrails: after the admin check (a non-admin is refused as before), before
    // the invitation row and the email. Every invitation is an outbound email from our own domain, so
    // an organization that can send without limit can damage the sending reputation of everyone.
    await this.guardrails?.assertInviteAllowed(tenantId, callerUserId);

    const { invitation, rawToken, roleKey } = await withTenant(
      this.prisma,
      tenantId,
      async (tx) => {
        // Seat limit: active seats + outstanding pending invites (FR-017).
        // The plan's entitlements (@landfall/entitlements) are the authority on the
        // seat cap; a null limit means unlimited.
        const subscription = await tx.subscription.findUnique({
          where: { tenantId },
          include: { plan: true },
        });
        if (subscription) {
          const entitlements = resolveEntitlements(subscription.plan);
          const [activeMembers, pendingInvites] = await Promise.all([
            tx.membership.count({ where: { tenantId, status: 'active' } }),
            tx.invitation.count({ where: { tenantId, status: 'pending' } }),
          ]);
          if (seatLimitReached(entitlements, activeMembers + pendingInvites)) {
            throw new HttpException(MEMBER_LIMIT_REACHED_MESSAGE, HttpStatus.PAYMENT_REQUIRED);
          }
        }

        const role = await tx.role.findUnique({
          where: { tenantId_key: { tenantId, key: dto.role } },
        });
        if (!role) {
          throw new NotFoundException(`Unknown role: ${dto.role}`);
        }

        const raw = randomBytes(32).toString('hex');
        const created = await tx.invitation.create({
          data: {
            tenantId,
            email: dto.email,
            roleId: role.id,
            tokenHash: this.hashToken(raw),
            status: 'pending',
            expiresAt: new Date(Date.now() + INVITE_TTL_MS),
            invitedBy: callerUserId,
          },
        });

        const event: DomainEvent = {
          id: randomUUID(),
          tenantId,
          type: 'invitation.sent',
          streamKey: 'org',
          seq: 1,
          actorType: 'human',
          actorId: callerUserId,
          payload: {
            invitationId: created.id,
            email: dto.email,
            role: dto.role,
          },
          occurredAt: new Date().toISOString(),
        };
        await this.outbox.enqueue(tx, event);

        return { invitation: created, rawToken: raw, roleKey: role.key };
      },
    );

    await this.sendInviteEmail(dto.email, rawToken, {
      organizationName: await this.organizationName(slug),
      role: roleKey,
      // 2026-09-13: an invitation sent from a war room lands the invitee in it.
      returnTo: dto.incidentId ? `/?warroom=1&slug=${encodeURIComponent(slug)}&incident=${encodeURIComponent(dto.incidentId)}` : undefined,
    });

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: callerUserId,
      action: 'invitation.sent',
      targetType: 'invitation',
      targetId: invitation.id,
      outcome: 'allowed',
    });

    // Feature 102 (US2). Emitted after the invitation exists and its email has
    // been dispatched, so a failed send is not counted as sent — the browser
    // call site this replaces fired on a successful HTTP response instead.
    //
    // HONEST NOTE on `count` (FR-016/SC-004): it is still 1 here, but it is no
    // longer a call-site literal standing in for an unknown — this endpoint
    // structurally invites exactly one address (`dto.email` is singular), so 1
    // is the true value. If a bulk-invite endpoint is ever added, it passes its
    // real count and this property starts varying. Recorded in quickstart.md
    // under SC-004 rather than deleted, because the property is truthful; it is
    // the population that is one-sided.
    this.analytics.capture(callerUserId, 'invite.sent', { count: 1 });

    return this.toContract({
      id: invitation.id,
      email: invitation.email,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      role: { key: roleKey },
    });
  }

  /**
   * Lists the tenant's invitations. Any active member of the org may read them.
   */
  async list(callerUserId: string, slug: string): Promise<Invitation[]> {
    const tenantId = await this.resolveTenantId(slug);

    return withTenant(this.prisma, tenantId, async (tx) => {
      const membership = await tx.membership.findUnique({
        where: { tenantId_userId: { tenantId, userId: callerUserId } },
      });
      if (!membership) {
        throw new ForbiddenException(
          'You are not a member of this organization',
        );
      }

      const invitations = await tx.invitation.findMany({
        where: { tenantId },
        include: { role: { select: { key: true } } },
        orderBy: { createdAt: 'desc' },
      });
      return invitations.map((i) => this.toContract(i));
    });
  }

  /**
   * Revokes a pending invitation. Owner/admin only (403 + denied audit
   * otherwise); 404 if no pending invitation with that id exists in the tenant.
   */
  async revoke(callerUserId: string, slug: string, id: string): Promise<void> {
    const tenantId = await this.resolveTenantId(slug);
    await this.requireAdmin(tenantId, callerUserId, 'invitation.revoked');

    const { count } = await withTenant(this.prisma, tenantId, (tx) =>
      tx.invitation.updateMany({
        where: { id, tenantId, status: 'pending' },
        data: { status: 'revoked' },
      }),
    );
    if (count === 0) {
      throw new NotFoundException(`No pending invitation found: ${id}`);
    }

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: callerUserId,
      action: 'invitation.revoked',
      targetType: 'invitation',
      targetId: id,
      outcome: 'allowed',
    });
  }

  /**
   * Accepts an invitation via its single-use token. Upserts the invitee's
   * native user, joins them to the inviting tenant (idempotent if already a
   * member), marks the invitation accepted, and returns a tenant-scoped session
   * JWT plus the user and memberships. Missing/expired/revoked/used → 410 Gone.
   */
  async accept(dto: AcceptInvitation): Promise<VerifyResult> {
    const tokenHash = this.hashToken(dto.token);
    const now = new Date();

    // Pre-tenant lookup: the accept endpoint is public and does not yet know
    // the tenant — the invitation row the token names is what decides it. A
    // bare `invitation.findFirst` here matched zero rows under the
    // least-privilege `landfall_app` role (`invitations` is FORCE RLS), so
    // every accept answered 410 regardless of the token's actual state. The
    // SECURITY DEFINER resolver (migration 0031) returns identifiers only;
    // the row itself is re-read tenant-scoped, with RLS back in force and
    // pinned to the inviting organization.
    const ref = await resolveInvitationByTokenHash(this.prisma, tokenHash);
    const invitation = ref
      ? await withTenant(this.prisma, ref.tenantId, (tx) =>
          tx.invitation.findFirst({ where: { id: ref.id, tokenHash } }),
        )
      : null;
    if (
      !invitation ||
      invitation.status !== 'pending' ||
      invitation.expiresAt <= now
    ) {
      throw new GoneException(
        'Invitation is invalid, expired, revoked, or already used',
      );
    }

    const tenantId = invitation.tenantId;

    // Native user upsert (users are not tenant-scoped).
    const nativeSubject = `native:${randomUUID()}`;
    const user = await this.prisma.user.upsert({
      where: { email: invitation.email },
      update: { emailVerified: true },
      create: {
        email: invitation.email,
        emailVerified: true,
        keycloakSub: nativeSubject,
      },
    });

    // Feature 043 dual-write. Keyed on the user's ACTUAL `keycloakSub`, not on
    // the value generated above: an upsert that hit the `update` branch left
    // the existing subject in place, and recording the unused one would create
    // an identity row that resolves to nobody.
    await recordUserIdentity(this.prisma, {
      userId: user.id,
      provider: 'native',
      issuer: NATIVE_ISSUER,
      subject: user.keycloakSub,
      email: user.email,
      emailVerified: true,
    });

    const roleKey = await withTenant(this.prisma, tenantId, async (tx) => {
      // Idempotent join: the (tenantId, userId) unique keeps this a no-op for
      // an existing member; a fresh invitee gets an active membership.
      await tx.membership.upsert({
        where: { tenantId_userId: { tenantId, userId: user.id } },
        update: {},
        create: {
          tenantId,
          userId: user.id,
          roleId: invitation.roleId,
          status: 'active',
          source: 'invite',
        },
      });

      // Resolve the invited role's key so the FGA tuple below reflects whether
      // the invitee is an org admin or a plain member.
      const role = await tx.role.findUnique({
        where: { id: invitation.roleId },
        select: { key: true },
      });

      await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: 'accepted' },
      });

      const event: DomainEvent = {
        id: randomUUID(),
        tenantId,
        type: 'invitation.accepted',
        streamKey: 'org',
        seq: 1,
        actorType: 'human',
        actorId: user.id,
        payload: {
          invitationId: invitation.id,
          userId: user.id,
          email: invitation.email,
        },
        occurredAt: new Date().toISOString(),
      };
      await this.outbox.enqueue(tx, event);

      return role?.key;
    });

    // Mirror the new membership into OpenFGA so PoliciesGuard checks reflect
    // real membership (US4/T050). Owner/admin invitees become `admin`,
    // everyone else `member`. Best-effort: a down FGA never breaks accept.
    await this.authz.writeTuples([
      {
        user: userSubject(user.id),
        relation:
          roleKey !== undefined && ADMIN_ROLE_KEYS.has(roleKey)
            ? 'admin'
            : 'member',
        object: orgObject(tenantId),
      },
    ]);

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: user.id,
      action: 'invitation.accepted',
      targetType: 'invitation',
      targetId: invitation.id,
      outcome: 'allowed',
    });

    // Close the inviter's loop ("did my invitation land?") — the template
    // shipped unsent. Best-effort twice over: lookups are caught here, and
    // MailerService swallows delivery failures — accept never fails on mail.
    try {
      const [inviter, org] = await Promise.all([
        this.prisma.user.findUnique({
          where: { id: invitation.invitedBy },
          select: { email: true },
        }),
        orgByTenantId(this.prisma, tenantId, { slug: true, name: true }),
      ]);
      if (inviter?.email && org) {
        await this.mailer.send(
          inviter.email,
          invitationAcceptedEmail({
            membersUrl: `${this.config.webBaseUrl}/o/${org.slug}?tab=settings`,
            // The joiner's chosen display name only — never their email
            // (the template's own contract).
            memberName: user.displayName,
            organizationName: org.name,
          }),
        );
      }
    } catch (error) {
      this.logger.warn(
        `Could not send invitation-accepted email: ${
          errorMessage(error)
        }`,
      );
    }

    // Cross-tenant by nature — see `OrganizationsService.listMembershipsForUser`'s
    // own header for why this cannot be a bare `membership.findMany({ where:
    // { userId } })` under `landfall_app` (issue #1308; verified live
    // 2026-08-10 as an empty `memberships` moments after this very accept()
    // created the membership).
    const membershipDtos: Membership[] = await this.organizations.listMembershipsForUser(user.id);

    const accessToken = await this.signSession(user.id, user.email, tenantId);

    const userDto: User = {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
    };

    // Feature 102 (US2). Feature 099 discovered that this path recorded no
    // registration at all, which is why the funnel undercounted by ~3.5x, and
    // fixed it by adding a browser call in the accept page. That fix worked but
    // was the wrong shape: it is correct only until someone adds a third way to
    // register. Emitting it here, where the account is actually created, makes
    // it correct by construction and immune to ad-blockers.
    const createdHere = user.keycloakSub === nativeSubject;
    if (createdHere) {
      this.analytics.capture(user.id, 'signup.completed', { method: 'invitation' });
    }

    // feature 114: mint a refresh token alongside the access token, same as
    // every other native session-issuing path. NOTE (found during this
    // feature's implementation, not this feature's own scope to fix): this
    // file's `signSession()` above (~line 571) is a SEPARATE, hand-rolled JWT
    // minter — not the canonical `SessionIssuer.signSession()` every other
    // path uses — and stamps `org` rather than `tid`/`sgen`. A silently-
    // refreshed session therefore CANONICALIZES to the standard shape (this
    // mint call fetches the org's actual `sessionGeneration`, same as every
    // other pinned mint), which only ever adds the pin this session was
    // missing — never removes one. Flagged here rather than fixed, since
    // reconciling the original mint's own claim shape is a separate concern.
    const acceptOrg = await orgByTenantId(this.prisma, tenantId, { sessionGeneration: true, slug: true });
    const { refreshToken } = await this.cliRefresh.mint({
      userId: user.id,
      tenantId,
      sgen: acceptOrg?.sessionGeneration ?? 0,
    });

    return {
      accessToken,
      refreshToken,
      user: userDto,
      memberships: membershipDtos,
      // An invited account starts password-less; the accept page offers
      // "create your password" when this is false, so the invitee is not left
      // with only a 1-hour session and no way to sign back in.
      passwordSet: user.passwordHash != null,
      // Feature 099. Did THIS request create the account, or did an existing
      // person accept an invitation to another organization?
      //
      // The upsert above does not report which branch it took, but its own
      // subject handling does: `create` stores the subject generated moments
      // ago, while `update` leaves whatever was already there. So equality
      // here means "created", and it is exact rather than a heuristic. The
      // comment on `recordUserIdentity` above depends on the same property.
      created: createdHere,
      // specs/20261017-oncall-contact-details (S1): the accept page's contact
      // step saves to this organization.
      ...(acceptOrg?.slug ? { organizationSlug: acceptOrg.slug } : {}),
    };
  }

  /**
   * Resolves the tenant id for a workspace slug (404 if unknown).
   *
   * Issue #986: this used to be a bare `organization.findUnique({ where:
   * { slug } })` — pre-tenant, so under the least-privilege `landfall_app`
   * role (`FORCE ROW LEVEL SECURITY`, no tenant context set yet) it matched
   * ZERO rows regardless of whether the org existed, and every caller (list/
   * invite/revoke) surfaced that as a raw "Organization not found: <slug>" on
   * the Members tab. `resolveTenantIdBySlug` is the `SECURITY DEFINER`
   * resolver built for exactly this pre-tenant lookup (see its own header
   * comment) — the same fix `OrganizationsService`/`AdmissionPolicyController`
   * already apply.
   */
  private async resolveTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return tenantId;
  }

  /**
   * The org's display name, for the invitation email. Best-effort: the template
   * falls back to generic copy when it is missing, which is a better outcome
   * than failing an invitation over a cosmetic lookup.
   */
  private async organizationName(slug: string): Promise<string | null> {
    try {
      // #1166: pre-tenant read — resolve through the SECURITY DEFINER helper,
      // then read the row tenant-scoped; a bare by-slug read matches zero rows
      // under the `landfall_app` FORCE-RLS role.
      const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
      if (!tenantId) return null;
      const org = await orgByTenantId(this.prisma, tenantId, { name: true });
      return org?.name ?? null;
    } catch (error) {
      this.logger.warn(
        `Could not resolve org name for ${slug}: ${
          errorMessage(error)
        }`,
      );
      return null;
    }
  }

  /**
   * Requires `userId` to hold an active owner/admin membership in `tenantId`.
   * Records a denied audit entry and throws 403 when the check fails.
   */
  private async requireAdmin(
    tenantId: string,
    userId: string,
    action: string,
  ): Promise<void> {
    await requireOrgAdmin(
      this.prisma,
      this.audit,
      tenantId,
      userId,
      action,
      'invitation',
      'You must be an owner or admin to manage invitations',
    );
  }

  private async sendInviteEmail(
    email: string,
    rawToken: string,
    context: { organizationName?: string | null; role?: string | null; returnTo?: string },
  ): Promise<void> {
    const returnTo = context.returnTo ? `&returnTo=${encodeURIComponent(context.returnTo)}` : '';
    const link = `${this.config.webBaseUrl}/invitations/accept?token=${rawToken}${returnTo}`;
    // MailerService logs and swallows a delivery failure itself — the
    // invitation row exists either way, and an admin who has just invited
    // someone must not see a 500 because SMTP blinked.
    await this.mailer.send(
      email,
      organizationInvitationEmail({
        acceptUrl: link,
        organizationName: context.organizationName,
        role: context.role,
        expiresInDays: INVITE_TTL_DAYS,
      }),
    );
  }

  private hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  private async signSession(
    sub: string,
    email: string,
    org: string,
  ): Promise<string> {
    const secret = new TextEncoder().encode(this.config.authSessionSecret);
    return new SignJWT({ email, org })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setIssuedAt()
      .setExpirationTime(SESSION_TTL)
      .sign(secret);
  }

  private toContract(row: InvitationWithRole): Invitation {
    return {
      id: row.id,
      email: row.email,
      role: row.role?.key,
      status: row.status as Invitation['status'],
      expiresAt: row.expiresAt.toISOString(),
    };
  }
}
