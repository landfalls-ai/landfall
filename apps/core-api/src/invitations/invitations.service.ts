import {
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { OpenFgaService } from '@landfall/auth';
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
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createTransport, type Transporter } from 'nodemailer';
import { SignJWT } from 'jose';
import { LANDFALL_SESSION_ISSUER } from '../onboarding/session-auth.guard';
import { NATIVE_ISSUER, recordUserIdentity } from '../tenant-idp/identity-dual-write';

/** Invitations are valid for 7 days and single-use (FR-013). */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Native Landfall session JWTs are short-lived (matches the onboarding flow). */
const SESSION_TTL = '1h';

/** From address for outbound invitation mail. */
const MAIL_FROM = 'Landfall <no-reply@landfall.app>';

/** Role keys permitted to invite/revoke teammates. */
const ADMIN_ROLE_KEYS = new Set(['owner', 'admin']);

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
  private readonly transporter: Transporter;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: AppConfigService,
    private readonly openfga: OpenFgaService,
  ) {
    const { host, port } = this.config.smtp;
    this.transporter = createTransport({ host, port, secure: false });
  }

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
            throw new HttpException(
              'Seat limit reached — upgrade required',
              HttpStatus.PAYMENT_REQUIRED,
            );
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

    await this.sendInviteEmail(dto.email, rawToken);

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: callerUserId,
      action: 'invitation.sent',
      targetType: 'invitation',
      targetId: invitation.id,
      outcome: 'allowed',
    });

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
    // the tenant, so the high-entropy token is resolved on the root client
    // (mirrors the magic-link verify flow). RLS scoping resumes below.
    const invitation = await this.prisma.invitation.findFirst({
      where: { tokenHash },
    });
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
    await this.openfga.writeTuples([
      {
        user: this.openfga.userSubject(user.id),
        relation:
          roleKey !== undefined && ADMIN_ROLE_KEYS.has(roleKey)
            ? 'admin'
            : 'member',
        object: this.openfga.orgObject(tenantId),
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

    const memberships = await this.prisma.membership.findMany({
      where: { userId: user.id },
    });

    const accessToken = await this.signSession(user.id, user.email, tenantId);

    const userDto: User = {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
    };
    const membershipDtos: Membership[] = memberships.map((m) => ({
      id: m.id,
      userId: m.userId,
      status: m.status,
      source: m.source,
    }));

    return { accessToken, user: userDto, memberships: membershipDtos };
  }

  /** Resolves the tenant id for a workspace slug (404 if unknown). */
  private async resolveTenantId(slug: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (!org) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return org.id;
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
    const membership = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
        include: { role: { select: { key: true } } },
      }),
    );

    const roleKey = membership?.role?.key;
    const authorized =
      membership?.status === 'active' &&
      roleKey !== undefined &&
      ADMIN_ROLE_KEYS.has(roleKey);

    if (!authorized) {
      await this.audit.record({
        tenantId,
        actorType: 'human',
        actorId: userId,
        action,
        targetType: 'invitation',
        outcome: 'denied',
      });
      throw new ForbiddenException(
        'You must be an owner or admin to manage invitations',
      );
    }
  }

  private async sendInviteEmail(email: string, rawToken: string): Promise<void> {
    const link = `${this.config.webBaseUrl}/invitations/accept?token=${rawToken}`;
    try {
      await this.transporter.sendMail({
        to: email,
        from: MAIL_FROM,
        subject: 'You have been invited to Landfall',
        text: `You have been invited to join a team on Landfall. Accept your invitation (valid for 7 days):\n\n${link}\n\nIf you were not expecting this, you can ignore this email.`,
        html: `<p>You have been invited to join a team on Landfall.</p><p><a href="${link}">Accept your invitation</a> (valid for 7 days).</p><p>If you were not expecting this, you can ignore this email.</p>`,
      });
    } catch (error) {
      // Delivery failure is logged, not surfaced — the invitation still exists.
      this.logger.error(
        `Failed to send invitation email: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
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
