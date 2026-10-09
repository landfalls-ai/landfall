import {
  ConflictException,
  ForbiddenException,
  Inject,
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
  withTenant, resolveTenantIdBySlug,
  type Membership as MembershipRow,
} from '@landfall/persistence';
import { AUTHORIZER, orgObject, userSubject, type Authorizer } from '@landfall/auth';
import { AuditService } from '@landfall/observability';
import { OutboxService, type DomainEvent } from '@landfall/events';
import type { CreateOrganization, Membership, MyOrganization, Organization } from '@landfall/contracts';
import {
  RETRACTION_DELIVERY_MODES,
  resolveAdminAdmitEnabled,
  resolveRetractionDeliveryMode,
  type GovernanceSettingsPatch,
  type RetractionDeliveryMode,
} from '@landfall/contracts';
import { randomUUID } from 'node:crypto';
import { listOrgAdmins, type OrgAdminView } from './org-admin';
import { DemoSeedService } from '../demo/demo-seed.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { sanitizeCampaign, type CampaignCodes } from '@landfall/product-analytics';

/** `GET/PATCH /o/:slug/governance-settings` (Main-Context Governance FR-021). */
export interface GovernanceSettingsView {
  retractionDeliveryMode: RetractionDeliveryMode;
  retractionDeliveryModes: RetractionDeliveryMode[];
  /** Feature 20260904-095747 (D2, FR-009): may this organization's admins
   * admit a waiting main-context item directly. A never-configured NULL
   * column reads as `true`. */
  adminAdmitEnabled: boolean;
  /** specs/20260921-101054-war-room-chat-context (FR-021): how long a
   * non-directed question waits for a human answer before Beacon takes the
   * turn, in ms. `null` = never configured; the reaction service then uses the
   * environment default (`CHAT_REACTION_QUESTION_GRACE_MS`, 20 000). */
  chatQuestionGraceMs: number | null;
}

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
    @Inject(AUTHORIZER) private readonly authz: Authorizer,
    private readonly demoSeed: DemoSeedService,
    private readonly analytics: AnalyticsService,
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
            // Main-Context Governance FR-027: a new organization starts with the
            // admission gate ENFORCING, written explicitly rather than left NULL
            // so the row says what it means (schema comment on `admissionPolicy`:
            // NULL is "never configured"). `enabledAt` is the grandfathering
            // cutoff (`libs/vetting/src/claims.ts:271`); for a brand-new org
            // nothing predates it.
            admissionPolicy: { enabled: true, mode: 'on', enabledAt: new Date().toISOString(), kinds: {} },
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

    // Feature 102 (US2). Emitted after the organization actually exists, so a
    // slug collision is not counted as a creation — the browser call site this
    // replaces fired on a successful response from one component, and could
    // never have seen an organization created by any other route.
    //
    // Paid-test measurement (2026-10-06): stamped with the owner's stored
    // campaign codes (`users.signup_campaign`, written at registration), so a
    // paid click is tied to an organization by an event no ad blocker can drop.
    this.analytics.capture(ownerUserId, 'org.created', {
      source: 'onboarding',
      ...(await this.ownerCampaign(ownerUserId)),
    });

    // Mirror the owner membership into OpenFGA so PoliciesGuard checks reflect
    // real membership (US4/T050). Best-effort: the authorizer swallows errors,
    // so a down FGA never breaks org creation.
    await this.authz.writeTuples([
      {
        user: userSubject(ownerUserId),
        relation: 'admin',
        object: orgObject(newOrgId),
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
   * The campaign codes stored with the owner's account at registration, or
   * none. Read only for the `org.created` analytics event, so it is
   * best-effort: any failure (no such user, a read error) yields no codes and
   * never fails the creation that already happened. `users` is not
   * tenant-scoped (no RLS), so this is a plain read by primary key. The stored
   * value is validated again on the way out, so nothing but a campaign code
   * can reach the event even if the column were written by hand.
   */
  private async ownerCampaign(ownerUserId: string): Promise<CampaignCodes> {
    try {
      const owner = await this.prisma.user.findUnique({
        where: { id: ownerUserId },
        select: { signupCampaign: true },
      });
      return sanitizeCampaign(owner?.signupCampaign) ?? {};
    } catch {
      return {};
    }
  }

  /**
   * Returns the organization for `slug`, enforcing that `userId` is a member.
   * 404 if no such org; 403 if the caller is not a member.
   */
  /** Feature 20260904-091743: owners and admins by display name, for members. */
  async listAdmins(slug: string, userId: string): Promise<OrgAdminView[]> {
    await this.getBySlug(slug, userId); // 404 unknown org, 403 non-member
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    return listOrgAdmins(this.prisma, tenantId);
  }

  async getBySlug(slug: string, userId: string): Promise<Organization> {
    // slug -> id is pre-tenant (it is what decides the tenant), so it goes
    // through the SECURITY DEFINER resolver; the row itself is ordinary tenant
    // data and is read inside `withTenant` once the tenant is known.
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({ where: { id: tenantId } }),
    );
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
   * Cross-tenant by nature (one user, many tenants), so it cannot be expressed
   * as a single tenant-scoped query: one statement cannot set the
   * per-transaction tenant GUC for many tenants at once. Under the
   * least-privilege `landfall_app` role a bare cross-tenant read of
   * `memberships` is RLS default-denied and returns ZERO rows — which made a
   * signed-in person look like they belonged to no organization at all.
   *
   * So: discover the tenant ids through the `SECURITY DEFINER` resolver
   * (migration 0025 — ids only, never row data), then re-enter RLS with
   * `withTenant` per tenant to read anything real. That is the same shape
   * 0012's SLO evaluator uses for the same reason.
   */
  async listForUser(userId: string): Promise<MyOrganization[]> {
    const tenantIds = await this.discoverTenantIds(userId);

    const organizations: MyOrganization[] = [];
    for (const tenantId of tenantIds) {
      const membership = await withTenant(this.prisma, tenantId, (tx) =>
        tx.membership.findUnique({
          where: { tenantId_userId: { tenantId, userId } },
          include: { organization: true, role: true },
        }),
      );
      if (!membership?.organization) continue;
      organizations.push({
        slug: membership.organization.slug,
        name: membership.organization.name,
        role: membership.role?.key ?? null,
      });
    }
    return organizations;
  }

  /**
   * The user's membership rows across all their tenants — the same discovery
   * as `listForUser`, but the raw rows rather than the org-shaped DTO. Shared
   * by every "who does this session belong to" response that mints outside a
   * single tenant scope: `AuthService.sessionResult` (login/register/dev
   * service-login) and `InvitationsService.accept`. All three used to read
   * with a bare `membership.findMany({ where: { userId } })`, which is
   * cross-tenant by nature — RLS default-denied under `landfall_app` — and
   * silently returned `[]` even for a membership that plainly existed
   * (verified live on dev 2026-08-10: `POST /auth/login` returning
   * `memberships: []` for an account with an active membership, and
   * `POST /invitations/accept`'s response making the same claim moments after
   * creating that very membership — issue #1308).
   */
  async listMembershipsForUser(userId: string): Promise<Membership[]> {
    const tenantIds = await this.discoverTenantIds(userId);

    const memberships: MembershipRow[] = [];
    for (const tenantId of tenantIds) {
      const membership = await withTenant(this.prisma, tenantId, (tx) =>
        tx.membership.findUnique({ where: { tenantId_userId: { tenantId, userId } } }),
      );
      if (membership) memberships.push(membership);
    }
    return memberships.map((m) => ({
      id: m.id,
      userId: m.userId,
      status: m.status,
      source: m.source,
    }));
  }

  /**
   * Tenant ids for the user's active memberships, discovered pre-tenant via
   * migration 0025's `SECURITY DEFINER` `landfall_list_user_tenant_ids`
   * (ids only, never row data) — the app role cannot enumerate a cross-tenant
   * `memberships` scan directly. Falls back to the direct query only on
   * `42883 undefined_function` (pre-0025 schema — db push / local / CI,
   * always superuser, RLS not in force); any other error propagates.
   */
  private async discoverTenantIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT tenant_id FROM landfall_list_user_tenant_ids(${userId}::uuid)
    `.catch(async (error: unknown) => {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        (error.meta as { code?: string } | undefined)?.code !== '42883'
      ) {
        throw error;
      }
      const legacy = await this.prisma.membership.findMany({
        where: { userId, status: 'active' },
        select: { tenantId: true },
      });
      return legacy.map((m) => ({ tenant_id: m.tenantId }));
    });
    return rows.map((r) => r.tenant_id);
  }

  /** Read the org-wide guest-join setting (feature 024). */
  async getGuestJoin(slug: string): Promise<{ guestJoinEnabled: boolean }> {
    // slug -> id pre-tenant, then the SETTING inside the tenant: it is ordinary
    // tenant row data, so a bare read is RLS default-denied under
    // `landfall_app` and surfaced as "Organization not found" on Settings.
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { guestJoinEnabled: true },
      }),
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return { guestJoinEnabled: org.guestJoinEnabled };
  }

  /** Read the org-wide governance settings (Main-Context Governance FR-021). */
  async getGovernanceSettings(slug: string): Promise<GovernanceSettingsView> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { retractionDeliveryMode: true, adminAdmitEnabled: true, chatQuestionGraceMs: true },
      }),
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return {
      retractionDeliveryMode: resolveRetractionDeliveryMode(org.retractionDeliveryMode),
      retractionDeliveryModes: [...RETRACTION_DELIVERY_MODES],
      adminAdmitEnabled: resolveAdminAdmitEnabled(org.adminAdmitEnabled),
      chatQuestionGraceMs: typeof org.chatQuestionGraceMs === 'number' ? org.chatQuestionGraceMs : null,
    };
  }

  /**
   * specs/20260921-101054-war-room-chat-context (FR-021, research R7): the
   * organization's question grace by TENANT ID, for the chat reaction service,
   * which already holds the tenant id off the event. `null` when never
   * configured (or the row is unreadable), so the caller falls back to
   * `AppConfigService.chatReaction.questionGraceMs`. Never throws.
   */
  async getChatQuestionGraceMs(tenantId: string): Promise<number | null> {
    try {
      const org = await withTenant(this.prisma, tenantId, (tx) =>
        tx.organization.findUnique({
          where: { id: tenantId },
          select: { chatQuestionGraceMs: true },
        }),
      );
      const v = org?.chatQuestionGraceMs;
      return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
    } catch {
      return null;
    }
  }

  /**
   * Main-Context Governance FR-021 (T049): the organization's retraction
   * delivery mode by TENANT ID, for a caller that already resolved tenancy
   * (the routing path resolves it exactly once, research R9). NULL, a legacy
   * value or garbage all resolve to `'urgency-routing'` — the closed enum is
   * the contract, so a column value that skipped validation still yields a
   * legal mode. The slug-keyed admin view is {@link getGovernanceSettings}.
   */
  async getRetractionDeliveryMode(tenantId: string): Promise<RetractionDeliveryMode> {
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { retractionDeliveryMode: true },
      }),
    );
    return resolveRetractionDeliveryMode(org?.retractionDeliveryMode);
  }

  /**
   * Change the org-wide governance settings (admin-gated at the controller).
   * The global AuditInterceptor records the PATCH; this ALSO writes a semantic
   * `governance.settings.changed` row with before/after, so the audit view can
   * say what changed without decoding a URL (the `mcp.tool.call` precedent).
   */
  async setGovernanceSettings(slug: string, patch: GovernanceSettingsPatch, actorId: string): Promise<GovernanceSettingsView> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    const before = await this.getGovernanceSettings(slug);
    const after: GovernanceSettingsView = {
      ...before,
      ...(patch.retractionDeliveryMode ? { retractionDeliveryMode: patch.retractionDeliveryMode } : {}),
      ...(typeof patch.adminAdmitEnabled === 'boolean' ? { adminAdmitEnabled: patch.adminAdmitEnabled } : {}),
      // `null` is a real value here (clear to the environment default); only an
      // ABSENT key leaves the setting unchanged.
      ...(patch.chatQuestionGraceMs !== undefined ? { chatQuestionGraceMs: patch.chatQuestionGraceMs } : {}),
    };
    // One audit row PER SETTING that actually changed (FR-010 of feature
    // 20260904-095747: "in the same way as a change of gate mode"), so the
    // audit view can name the setting and its before/after without decoding a
    // PATCH body; a PATCH that changes nothing writes nothing.
    const changed: Array<{ setting: 'retractionDeliveryMode' | 'adminAdmit' | 'chatQuestionGraceMs'; before: string | boolean | number | null; after: string | boolean | number | null }> = [];
    if (after.retractionDeliveryMode !== before.retractionDeliveryMode) {
      changed.push({ setting: 'retractionDeliveryMode', before: before.retractionDeliveryMode, after: after.retractionDeliveryMode });
    }
    if (after.adminAdmitEnabled !== before.adminAdmitEnabled) {
      changed.push({ setting: 'adminAdmit', before: before.adminAdmitEnabled, after: after.adminAdmitEnabled });
    }
    if (after.chatQuestionGraceMs !== before.chatQuestionGraceMs) {
      changed.push({ setting: 'chatQuestionGraceMs', before: before.chatQuestionGraceMs, after: after.chatQuestionGraceMs });
    }
    if (changed.length === 0) return after;

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({
        where: { id: tenantId },
        data: { retractionDeliveryMode: after.retractionDeliveryMode, adminAdmitEnabled: after.adminAdmitEnabled, chatQuestionGraceMs: after.chatQuestionGraceMs },
      }),
    );
    for (const c of changed) {
      try {
        await this.audit.record({
          tenantId,
          actorType: 'human',
          actorId,
          action: 'governance.settings.changed',
          targetType: 'organization',
          targetId: slug,
          outcome: 'allowed',
          metadata: { setting: c.setting, before: c.before, after: c.after },
        });
      } catch {
        // Best-effort, like every semantic audit write; the interceptor row exists regardless.
      }
    }
    return after;
  }

  /** Set the org-wide guest-join setting (admin-gated at the controller). */
  async setGuestJoin(slug: string, enabled: boolean): Promise<{ guestJoinEnabled: boolean }> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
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
      // 594-scim-onboarding (R12/S3): always present, identical formula to
      // ScimService.scimBase() — one server-side source of truth for both the
      // ingest path and the admin panel's display, so the panel never has to
      // guess this from a build-time client env var.
      scimBaseUrl: `${this.config.publicBaseUrl}/scim/v2/${org.slug}`,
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
