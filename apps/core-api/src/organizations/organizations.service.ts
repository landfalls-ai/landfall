import {
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  Prisma,
  PrismaService,
  seedDefaultRoles,
  withTenant,
} from '@landfall/persistence';
import { OpenFgaService } from '@landfall/auth';
import { AuditService } from '@landfall/observability';
import { OutboxService, type DomainEvent } from '@landfall/events';
import type { CreateOrganization, MyOrganization, Organization } from '@landfall/contracts';
import { randomUUID } from 'node:crypto';
import { DemoSeedService } from '../demo/demo-seed.service';

/** A trial lasts 14 days from creation. */
const TRIAL_PERIOD_MS = 14 * 24 * 60 * 60 * 1000;

/** The seeded default plan every new organization starts on. */
const STARTER_PLAN_KEY = 'starter';

/** Shape of the persisted Organization row we map into the contract DTO. */
type OrganizationRow = {
  id: string;
  slug: string;
  name: string;
  ownerUserId: string | null;
  ssoEnabled: boolean;
  scimEnabled: boolean;
  guestJoinEnabled: boolean;
  /**
   * Feature 043 FR-049. Present when the row was read in full (`getBySlug`);
   * absent on the narrow projection the create path builds, where the answer is
   * trivially "no" — a freshly-created organization was never brokered.
   */
  keycloakOrgId?: string | null;
  ssoConfig?: unknown;
};

/**
 * Provisions and reads organizations (US2). Creation runs inside a
 * {@link withTenant} transaction so every write satisfies PostgreSQL RLS, and
 * atomically seeds roles, the owner membership, a trialing subscription, an
 * audit entry and an outbox event.
 */
@Injectable()
export class OrganizationsService {
  private readonly logger = new Logger(OrganizationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: AppConfigService,
    private readonly openfga: OpenFgaService,
    private readonly demoSeed: DemoSeedService,
  ) {}

  /**
   * Creates an organization owned by `ownerUserId`. Rejects a duplicate slug
   * with 409. Everything is written under the new org's tenant GUC so RLS is
   * satisfied (the org's own `id` is its tenant id).
   */
  async create(
    ownerUserId: string,
    dto: CreateOrganization,
  ): Promise<Organization> {
    const newOrgId = randomUUID();
    const now = new Date();
    const trialEndsAt = new Date(now.getTime() + TRIAL_PERIOD_MS);

    const starter = await this.prisma.plan.findUnique({
      where: { key: STARTER_PLAN_KEY },
    });
    if (!starter) {
      throw new InternalServerErrorException(
        'Default starter plan is not seeded',
      );
    }

    let organization: OrganizationRow;
    try {
      organization = await withTenant(this.prisma, newOrgId, async (tx) => {
        // The org's own id IS the tenant id; the tenant GUC is set to newOrgId
        // for this transaction, so each insert below passes its RLS WITH CHECK.
        const org = await tx.organization.create({
          data: {
            id: newOrgId,
            ownerUserId,
            slug: dto.slug,
            name: dto.name,
          },
        });

        await seedDefaultRoles(tx, newOrgId);

        // Look up the freshly-seeded `owner` role within this tenant tx so the
        // owner membership carries its role link (schema 0003).
        const ownerRole = await tx.role.findUnique({
          where: { tenantId_key: { tenantId: newOrgId, key: 'owner' } },
        });
        if (!ownerRole) {
          throw new InternalServerErrorException(
            'Owner role was not seeded for the new organization',
          );
        }

        await tx.membership.create({
          data: {
            tenantId: newOrgId,
            userId: ownerUserId,
            roleId: ownerRole.id,
            status: 'active',
            source: 'owner',
          },
        });

        await tx.subscription.create({
          data: {
            tenantId: newOrgId,
            planId: starter.id,
            state: 'trialing',
            trialEndsAt,
          },
        });

        const event: DomainEvent = {
          id: randomUUID(),
          tenantId: newOrgId,
          type: 'org.created',
          streamKey: 'org',
          seq: 1,
          actorType: 'human',
          actorId: ownerUserId,
          payload: {
            organizationId: newOrgId,
            slug: dto.slug,
            name: dto.name,
            ownerUserId,
          },
          occurredAt: now.toISOString(),
        };
        await this.outbox.enqueue(tx, event);

        return org;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(`Slug already taken: ${dto.slug}`);
      }
      throw error;
    }

    await this.audit.record({
      tenantId: newOrgId,
      actorType: 'human',
      actorId: ownerUserId,
      action: 'org.created',
      targetType: 'organization',
      targetId: newOrgId,
      outcome: 'allowed',
    });

    // Mirror the owner membership into OpenFGA so PoliciesGuard checks reflect
    // real membership (US4/T050). Best-effort: OpenFgaService swallows errors,
    // so a down FGA never breaks org creation.
    await this.openfga.writeTuples([
      {
        user: this.openfga.userSubject(ownerUserId),
        relation: 'admin',
        object: this.openfga.orgObject(newOrgId),
      },
    ]);

    // Feature 036 US1: seed the first-run guided demo. Fire-and-forget — best
    // effort, non-blocking, and internally idempotent (DemoSeedService never
    // throws past this call and skips entirely when FIRST_RUN_DEMO_ENABLED=false).
    void this.demoSeed
      .seedFirstRunDemo(dto.slug, newOrgId, ownerUserId)
      .catch((e) => this.logger.warn(`first-run demo seed failed for ${dto.slug}: ${(e as Error).message}`));

    return this.toContract(organization);
  }

  /**
   * Returns the organization for `slug`, enforcing that `userId` is a member.
   * 404 if no such org; 403 if the caller is not a member.
   */
  async getBySlug(slug: string, userId: string): Promise<Organization> {
    const org = await this.prisma.organization.findUnique({ where: { slug } });
    if (!org) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }

    const membership = await withTenant(this.prisma, org.id, (tx) =>
      tx.membership.findUnique({
        where: { tenantId_userId: { tenantId: org.id, userId } },
      }),
    );
    // Prompt revocation (US6/T065): a non-active membership (e.g. a SCIM
    // `deprovisioned` member) has no access even while its session JWT is still
    // unexpired — access is gated on the live membership status, not the token.
    if (!membership || membership.status !== 'active') {
      throw new ForbiddenException('You are not a member of this organization');
    }

    return this.toContract(org);
  }

  /**
   * Lists the active organizations `userId` belongs to (feature 037): the
   * "join an existing organization" surface — a returning or newly-registered
   * user picks from orgs they already have a membership in, instead of only
   * ever being offered "create a new organization" (a real gap: someone who
   * registers with the same email an admin already invited, or a returning
   * user with 1+ orgs, previously had no way to land anywhere but Create).
   *
   * Cross-tenant by nature (one user, many tenants) — this direct query
   * bypasses per-tenant RLS the same way `getBySlug`'s initial org lookup and
   * `TenantContextMiddleware`'s pre-tenant slug read already do today (see
   * libs/persistence/README.md): the app currently runs as the bootstrap
   * superuser, where RLS is bypassed. A single SQL statement can't set the
   * per-transaction tenant GUC for many tenants at once, so when the app
   * switches to the least-privilege `landfall_app` role this must move to a
   * SECURITY DEFINER function (mirroring `landfall_resolve_tenant_by_slug`,
   * migration 0006) rather than a plain Prisma query.
   */
  async listForUser(userId: string): Promise<MyOrganization[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { userId, status: 'active' },
      include: { organization: true, role: true },
    });
    return memberships.map((m) => ({
      slug: m.organization.slug,
      name: m.organization.name,
      role: m.role?.key ?? null,
    }));
  }

  /** Read the org-wide guest-join setting (feature 024). */
  async getGuestJoin(slug: string): Promise<{ guestJoinEnabled: boolean }> {
    const org = await this.prisma.organization.findUnique({
      where: { slug },
      select: { guestJoinEnabled: true },
    });
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return { guestJoinEnabled: org.guestJoinEnabled };
  }

  /** Set the org-wide guest-join setting (admin-gated at the controller). */
  async setGuestJoin(slug: string, enabled: boolean): Promise<{ guestJoinEnabled: boolean }> {
    const org = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({ where: { id: org.id }, data: { guestJoinEnabled: enabled } }),
    );
    return { guestJoinEnabled: enabled };
  }

  private toContract(org: OrganizationRow): Organization {
    return {
      id: org.id,
      slug: org.slug,
      name: org.name,
      ownerUserId: org.ownerUserId ?? undefined,
      ssoEnabled: org.ssoEnabled,
      scimEnabled: org.scimEnabled,
      guestJoinEnabled: org.guestJoinEnabled,
      workspaceUrl: `${this.config.publicBaseUrl}/o/${org.slug}`,
      // Feature 043 FR-049 — the data behind the re-configuration prompt. True
      // means this organization's people are signing in through the DEPRECATED
      // Keycloak brokering path, which stops working when the transition window
      // closes; its administrators must re-run the SSO wizard against their own
      // IdP directly. Expected to be false everywhere, always: research
      // Decision 9 records that no organization has ever been brokered in any
      // environment (`dev` runs without Keycloak, `prod` was never applied).
      deprecatedBrokerPath:
        (org.keycloakOrgId ?? null) !== null || (org.ssoConfig ?? null) !== null,
    };
  }
}
