import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  DEFAULT_SYSTEM_ROLE_KEYS,
  PrismaService,
  resolveTenantIdBySlug,
  withTenant,
  type DbClient,
} from '@landfall/persistence';
import { AUTHORIZER, orgObject, userSubject, type Authorizer } from '@landfall/auth';
import { AuditService } from '@landfall/observability';
import type { ScimGroupRoleMappingView } from '@landfall/contracts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { ScimOrg } from './scim-token.guard';
import {
  coerceScimBoolean,
  extractEmail,
  isUuid,
  parseEqFilter,
  scimError,
  SCIM_GROUP_SCHEMA,
  SCIM_LIST_RESPONSE_SCHEMA,
  SCIM_USER_SCHEMA,
  type ScimGroupPayload,
  type ScimGroupRef,
  type ScimListResponse,
  type ScimPatchOp,
  type ScimUserPayload,
  type ScimUserResource,
} from './scim.types';
import { recordUserIdentity, scimIssuer } from '../tenant-idp/identity-dual-write';
import { ADMIN_ROLE_KEYS } from '../organizations/org-admin';
import { MemberContactService } from '../member-contact/member-contact.service';


/** Role granted to a SCIM member whose group(s) map to nothing known. */
const DEFAULT_ROLE_KEY = 'responder';

/** A resolved membership joined with its user + role key (tenant-scoped read). */
interface MembershipRecord {
  membershipId: string;
  userId: string;
  email: string;
  status: string;
  roleKey: string | undefined;
}

/**
 * Inbound SCIM 2.0 provisioning adapter (US6, T063–T065) plus the per-org SCIM
 * enable/disable admin operations (T066).
 *
 * This is a thin, hand-rolled adapter (research.md §4) that maps SCIM Users and
 * group-derived roles onto Landfall's existing {@link withTenant} `User` /
 * `Membership` / `Role` model — the same model invitations use — and mirrors the
 * resulting role into OpenFGA. All writes run under the tenant GUC so RLS keeps
 * them isolated, and every mutation is audited.
 */
@Injectable()
export class ScimService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTHORIZER) private readonly authz: Authorizer,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    // specs/20261017-oncall-contact-details (plan.md M1): deprovision is the
    // one path that ends a membership, so it erases the member's contact
    // details in the same transaction.
    private readonly memberContact: MemberContactService,
  ) {}

  // --------------------------------------------------------------------------
  // T066 — per-org enable / disable
  // --------------------------------------------------------------------------

  /**
   * Enables SCIM for `org` and issues a fresh per-org bearer token. Only the
   * token's SHA-256 hash is persisted; the raw token is returned to the caller
   * exactly once and never again. Audited as `scim.enabled`.
   */
  async enable(
    actorUserId: string,
    slug: string,
  ): Promise<{ token: string }> {
    const org = await this.resolveOrgBySlug(slug);
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({
        where: { id: org.id },
        data: { scimEnabled: true, scimTokenHash: tokenHash },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'scim.enabled',
      targetType: 'organization',
      targetId: org.id,
      outcome: 'allowed',
    });

    return { token: rawToken };
  }

  /** Disables SCIM for the org identified by `slug` and clears the token hash. */
  async disable(actorUserId: string, slug: string): Promise<void> {
    const org = await this.resolveOrgBySlug(slug);
    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({
        where: { id: org.id },
        data: { scimEnabled: false, scimTokenHash: null },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'scim.disabled',
      targetType: 'organization',
      targetId: org.id,
      outcome: 'allowed',
    });
  }

  // --------------------------------------------------------------------------
  // T063/T064 — Users
  // --------------------------------------------------------------------------

  /**
   * Provisions (or idempotently links) a user into `org`. Creates/links the
   * native `User` by email and an `active` `Membership` (`source=scim`) whose
   * role is derived from the SCIM user's group(s), then mirrors the role into
   * OpenFGA. An existing email links to the same membership rather than
   * duplicating it. Audited as `scim.provisioned`.
   */
  async provisionUser(
    org: ScimOrg,
    payload: ScimUserPayload,
  ): Promise<ScimUserResource> {
    const email = extractEmail(payload);
    if (!email) {
      throw scimError(400, 'userName or emails is required', 'invalidValue');
    }

    // Users are not tenant-scoped; upsert by email (mirrors invitations/accept).
    const user = await this.prisma.user.upsert({
      where: { email },
      update: { emailVerified: true },
      create: {
        email,
        emailVerified: true,
        keycloakSub: `scim:${randomUUID()}`,
      },
    });

    // ── Feature 043 (FR-046) ─────────────────────────────────────────────
    // Record the SCIM identity, and — when the directory supplies one — the
    // IdP's OWN `externalId` as a `tenant_oidc` identity for this org.
    //
    // The second is the point of this change: a person provisioned with their
    // provider's subject is later matched at sign-in DETERMINISTICALLY BY
    // SUBJECT (step 1 of the resolver) rather than heuristically by email. That
    // is strictly safer — email linking depends on a domain claim and on the
    // IdP's own `email_verified` assertion, and subject matching depends on
    // neither.
    await recordUserIdentity(this.prisma, {
      userId: user.id,
      provider: 'scim',
      issuer: scimIssuer(org.id),
      subject: user.keycloakSub,
      tenantId: org.id,
      email: user.email,
      emailVerified: true,
    });
    if (payload.externalId) {
      const provider = await this.prisma.tenantIdentityProvider.findUnique({
        where: { tenantId: org.id },
        select: { issuer: true },
      });
      if (provider) {
        await recordUserIdentity(this.prisma, {
          userId: user.id,
          provider: 'tenant_oidc',
          issuer: provider.issuer,
          subject: payload.externalId,
          tenantId: org.id,
          email: user.email,
          emailVerified: true,
        });
      }
    }

    const effectiveRoleKey = await withTenant(
      this.prisma,
      org.id,
      async (tx) => {
        // Resolved FIRST, inside this transaction: a lookup failure (S1) then
        // aborts before the membership.upsert below ever runs, so a transient
        // DB blip can never silently downgrade a user to the default role.
        const roleKey = await this.resolveRoleKey(tx, org.id, payload.groups);
        const role = await this.resolveRole(tx, org.id, roleKey);
        await tx.membership.upsert({
          where: { tenantId_userId: { tenantId: org.id, userId: user.id } },
          // Idempotent link: reactivate + realign role for an existing member,
          // never a duplicate row (unique on tenantId+userId).
          update: { status: 'active', roleId: role.id },
          create: {
            tenantId: org.id,
            userId: user.id,
            roleId: role.id,
            status: 'active',
            source: 'scim',
          },
        });
        return role.key;
      },
    );

    await this.writeMemberTuple(org.id, user.id, effectiveRoleKey);

    await this.audit.record({
      tenantId: org.id,
      actorType: 'system',
      actorId: 'scim',
      action: 'scim.provisioned',
      targetType: 'user',
      targetId: user.id,
      outcome: 'allowed',
      metadata: { email, roleKey: effectiveRoleKey },
    });

    return this.toScimUser(org, user.id, email, 'active', effectiveRoleKey);
  }

  /** Reads a provisioned user by its SCIM id (the Landfall user id). 404 if absent. */
  async getUser(org: ScimOrg, id: string): Promise<ScimUserResource> {
    const record = await this.loadMembership(org.id, id);
    if (!record) {
      throw scimError(404, `User not found: ${id}`);
    }
    return this.toScimUser(
      org,
      record.userId,
      record.email,
      record.status,
      record.roleKey,
    );
  }

  /**
   * Lists provisioned users, optionally narrowed by a simple
   * `userName eq "…"` filter. Returns a SCIM ListResponse.
   */
  async listUsers(
    org: ScimOrg,
    filter?: string,
  ): Promise<ScimListResponse<ScimUserResource>> {
    let email: string | undefined;
    if (filter) {
      const parsed = parseEqFilter(filter);
      if (!parsed || parsed.attribute.toLowerCase() !== 'username') {
        throw scimError(400, `Unsupported filter: ${filter}`, 'invalidFilter');
      }
      email = parsed.value;
    }

    const records = await withTenant(this.prisma, org.id, async (tx) => {
      const memberships = await tx.membership.findMany({
        where: {
          tenantId: org.id,
          source: 'scim',
          ...(email ? { user: { email } } : {}),
        },
        include: { user: true, role: { select: { key: true } } },
      });
      return memberships.map((m) => this.toRecord(m));
    });

    const resources = records.map((r) =>
      this.toScimUser(org, r.userId, r.email, r.status, r.roleKey),
    );
    return {
      schemas: [SCIM_LIST_RESPONSE_SCHEMA],
      totalResults: resources.length,
      itemsPerPage: resources.length,
      startIndex: 1,
      Resources: resources,
    };
  }

  /**
   * Applies a SCIM PATCH to a provisioned user. Supports `active:false`
   * (deprovision — see {@link deprovision}) and group/role changes (re-map the
   * Membership role + rewrite the OpenFGA tuple). `active:true` reactivates a
   * previously deprovisioned membership.
   */
  async patchUser(
    org: ScimOrg,
    id: string,
    patch: ScimPatchOp,
  ): Promise<ScimUserResource> {
    if (!isUuid(id)) {
      throw scimError(404, `User not found: ${id}`);
    }

    const { nextActive, nextGroups } = this.parsePatch(patch);

    if (nextActive === false) {
      await this.deprovision(org, id);
      return this.getUser(org, id);
    }

    const record = await this.loadMembership(org.id, id);
    if (!record) {
      throw scimError(404, `User not found: ${id}`);
    }

    const effectiveRoleKey = await withTenant(
      this.prisma,
      org.id,
      async (tx) => {
        const data: { status?: 'active'; roleId?: string } = {};
        if (nextActive === true) {
          data.status = 'active';
        }
        let roleKey = record.roleKey;
        if (nextGroups !== undefined) {
          // Resolved FIRST, inside this transaction — same fail-closed
          // reasoning as provisionUser (S1): a lookup failure aborts before
          // the membership.update below.
          const nextRoleKey = await this.resolveRoleKey(tx, org.id, nextGroups);
          const role = await this.resolveRole(tx, org.id, nextRoleKey);
          data.roleId = role.id;
          roleKey = role.key;
        }
        if (Object.keys(data).length > 0) {
          await tx.membership.update({
            where: { id: record.membershipId },
            data,
          });
        }
        return roleKey;
      },
    );

    // If the role changed, rewrite the tuple: drop the old relation, add the new.
    if (nextGroups !== undefined && effectiveRoleKey !== record.roleKey) {
      await this.clearOrgTuples(org.id, record.userId);
    }
    await this.writeMemberTuple(org.id, record.userId, effectiveRoleKey);

    await this.audit.record({
      tenantId: org.id,
      actorType: 'system',
      actorId: 'scim',
      action: 'scim.updated',
      targetType: 'user',
      targetId: record.userId,
      outcome: 'allowed',
      metadata: { roleKey: effectiveRoleKey ?? null },
    });

    const active = nextActive === true || record.status === 'active';
    return this.toScimUser(
      org,
      record.userId,
      record.email,
      active ? 'active' : record.status,
      effectiveRoleKey,
    );
  }

  /** Hard deprovision via `DELETE /Users/:id`. */
  async deleteUser(org: ScimOrg, id: string): Promise<void> {
    await this.deprovision(org, id);
  }

  // --------------------------------------------------------------------------
  // T065 — deprovision (prompt revocation)
  // --------------------------------------------------------------------------

  /**
   * Deprovisions a user from `org` promptly (FR-025): the `Membership` is set
   * to `deprovisioned`, every live `Session` for that user in this tenant is
   * revoked (`revokedAt`), and the user's OpenFGA org tuples (`member`/`admin`)
   * are deleted — so no protected action succeeds afterward even while the
   * user's session JWT is still unexpired. Audited as `scim.deprovisioned`.
   */
  async deprovision(org: ScimOrg, id: string): Promise<void> {
    if (!isUuid(id)) {
      throw scimError(404, `User not found: ${id}`);
    }

    const found = await withTenant(this.prisma, org.id, async (tx) => {
      const membership = await tx.membership.findUnique({
        where: { tenantId_userId: { tenantId: org.id, userId: id } },
        select: { id: true },
      });
      if (!membership) {
        return false;
      }
      // FR-007: the member's on-call contact details end with the membership,
      // in this transaction and before the status changes, so there is no
      // moment where a deprovisioned membership still has them. A rollback
      // keeps both.
      await this.memberContact.eraseForMembership(tx, org.id, id);
      await tx.membership.update({
        where: { id: membership.id },
        data: { status: 'deprovisioned' },
      });
      // Prompt session revocation for this tenant (no-op if none are persisted).
      await tx.session.updateMany({
        where: { tenantId: org.id, userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return true;
    });

    if (!found) {
      throw scimError(404, `User not found: ${id}`);
    }

    await this.clearOrgTuples(org.id, id);

    // FR-047: remove this organization's identity links for the person as well
    // as ending the membership. Leaving them would let a RE-provisioned person
    // inherit a stale binding — and the binding carries a subject chosen by the
    // customer's IdP, so inheriting one is not a cosmetic problem.
    await this.prisma.userIdentity
      .deleteMany({ where: { tenantId: org.id, userId: id } })
      .catch(() => undefined);

    await this.audit.record({
      tenantId: org.id,
      actorType: 'system',
      actorId: 'scim',
      action: 'scim.deprovisioned',
      targetType: 'user',
      targetId: id,
      outcome: 'allowed',
    });
  }

  // --------------------------------------------------------------------------
  // Groups (minimal — group→role mapping storage)
  // --------------------------------------------------------------------------

  /**
   * Echoes a SCIM Group resource back to the identity provider's `POST`/`PATCH
   * /Groups` push. Deliberately a PURE PROTOCOL ECHO with no side effect on
   * this feature's durable group→role mapping (`scimGroupRoleMapping`
   * — senior design review M1, 2026-09-11, CRITICAL fix):
   *
   * An earlier design had this method upsert a naming-convention-derived role
   * into the durable table on every call. That was a real privilege-demotion
   * bug: a real IdP pushes its FULL group roster on every scheduled sync
   * regardless of whether anything changed, so the very next routine sync
   * after an admin explicitly mapped a group (e.g. "platform-admins" → admin
   * via the settings panel) would have silently overwritten that mapping back
   * to whatever `roleKeyForGroupName` produces (typically the `responder`
   * default) — a permanent, invisible demotion of everyone in that group,
   * audited only as `actorType: 'system'`.
   *
   * The naming convention itself is preserved, but ONLY as an unpersisted,
   * in-request fallback inside {@link resolveRoleKey} (FR-011) — it was never
   * meant to become a stored row. The durable table's only writer/eraser is
   * the admin-facing `setGroupRoleMapping`/`removeGroupRoleMapping` below,
   * both of which always carry a human `actorId`.
   */
  upsertGroup(org: ScimOrg, payload: ScimGroupPayload): Record<string, unknown> {
    const displayName = payload.displayName?.trim();
    if (!displayName) {
      throw scimError(400, 'displayName is required', 'invalidValue');
    }

    const id = randomUUID();
    return {
      schemas: [SCIM_GROUP_SCHEMA],
      id,
      displayName,
      meta: {
        resourceType: 'Group',
        location: `${this.scimBase(org)}/Groups/${id}`,
      },
    };
  }

  // --------------------------------------------------------------------------
  // 594-scim-onboarding (#597) — admin-facing durable group→role mappings.
  // This is the ONLY writer/eraser of `scimGroupRoleMapping` — see the
  // `upsertGroup` doc comment above for why that is load-bearing.
  // --------------------------------------------------------------------------

  /** Lists every group→role mapping configured for `slug`, ordered by group name. */
  async listGroupRoleMappings(slug: string): Promise<ScimGroupRoleMappingView[]> {
    const org = await this.resolveOrgBySlug(slug);
    const rows = await withTenant(this.prisma, org.id, (tx) =>
      tx.scimGroupRoleMapping.findMany({
        where: { tenantId: org.id },
        orderBy: { groupName: 'asc' },
      }),
    );
    const displayNameById = await this.resolveDisplayNames(
      rows.map((r) => r.updatedBy).filter((id): id is string => id !== null),
    );
    return rows.map((row) => ({
      groupName: row.groupName,
      roleKey: row.roleKey,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy ? (displayNameById.get(row.updatedBy) ?? null) : null,
    }));
  }

  /**
   * Creates or updates a group→role mapping. `groupName` is normalized
   * (trimmed + lowercased) before matching/storing (FR-012). Audited as
   * `scim.group_role_mapping.set` with a human actor.
   */
  async setGroupRoleMapping(
    actorUserId: string,
    slug: string,
    groupName: string,
    roleKey: string,
  ): Promise<ScimGroupRoleMappingView> {
    const org = await this.resolveOrgBySlug(slug);
    const normalized = groupName.trim().toLowerCase();
    const normalizedRoleKey = roleKey.trim();
    if (!normalized) {
      throw new BadRequestException('groupName must not be empty');
    }
    if (!normalizedRoleKey) {
      throw new BadRequestException('roleKey is required');
    }

    const row = await withTenant(this.prisma, org.id, (tx) =>
      tx.scimGroupRoleMapping.upsert({
        where: { tenantId_groupName: { tenantId: org.id, groupName: normalized } },
        update: { roleKey: normalizedRoleKey, updatedBy: actorUserId },
        create: {
          tenantId: org.id,
          groupName: normalized,
          roleKey: normalizedRoleKey,
          createdBy: actorUserId,
          updatedBy: actorUserId,
        },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'scim.group_role_mapping.set',
      targetType: 'scim_group_role_mapping',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { groupName: normalized, roleKey: normalizedRoleKey },
    });

    const displayNameById = await this.resolveDisplayNames([actorUserId]);
    return {
      groupName: row.groupName,
      roleKey: row.roleKey,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: displayNameById.get(actorUserId) ?? null,
    };
  }

  /**
   * Removes a group→role mapping. Idempotent — deleting an absent mapping is
   * not an error (matches this codebase's general idempotent-delete
   * convention). Audited as `scim.group_role_mapping.removed`.
   */
  async removeGroupRoleMapping(
    actorUserId: string,
    slug: string,
    groupName: string,
  ): Promise<void> {
    const org = await this.resolveOrgBySlug(slug);
    const normalized = groupName.trim().toLowerCase();
    await withTenant(this.prisma, org.id, (tx) =>
      tx.scimGroupRoleMapping.deleteMany({
        where: { tenantId: org.id, groupName: normalized },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'scim.group_role_mapping.removed',
      targetType: 'scim_group_role_mapping',
      outcome: 'allowed',
      metadata: { groupName: normalized },
    });
  }

  /**
   * Resolves a batch of user ids to display names (`displayName ?? email's
   * local part`), the exact pattern `tenant-idp.service.ts` uses for
   * `testedBy` (024/031: no raw identifier ever reaches a human).
   */
  private async resolveDisplayNames(
    userIds: string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) {
      return new Map();
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, displayName: true, email: true },
    });
    return new Map(
      users.map((u) => [u.id, u.displayName ?? u.email.split('@')[0]]),
    );
  }

  // --------------------------------------------------------------------------
  // Internals
  // --------------------------------------------------------------------------

  /** Resolves an org (id + slug) for an admin-path slug (404 if unknown). */
  private async resolveOrgBySlug(slug: string): Promise<ScimOrg> {
    // #1166: SECURITY DEFINER resolver — a bare by-slug read matches zero rows
    // under the landfall_app FORCE-RLS role.
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return { id, slug };
  }

  /** Loads a tenant-scoped membership by user id, or `undefined`. */
  private async loadMembership(
    tenantId: string,
    id: string,
  ): Promise<MembershipRecord | undefined> {
    if (!isUuid(id)) {
      return undefined;
    }
    return withTenant(this.prisma, tenantId, async (tx) => {
      const membership = await tx.membership.findUnique({
        where: { tenantId_userId: { tenantId, userId: id } },
        include: { user: true, role: { select: { key: true } } },
      });
      return membership ? this.toRecord(membership) : undefined;
    });
  }

  private toRecord(membership: {
    id: string;
    userId: string;
    status: string;
    user: { email: string };
    role: { key: string } | null;
  }): MembershipRecord {
    return {
      membershipId: membership.id,
      userId: membership.userId,
      email: membership.user.email,
      status: membership.status,
      roleKey: membership.role?.key,
    };
  }

  /**
   * Resolves the Landfall `Role` for `roleKey` within the tenant, falling back to
   * the default role when the requested key is not seeded for this org.
   */
  private async resolveRole(
    tx: DbClient,
    tenantId: string,
    roleKey: string,
  ): Promise<{ id: string; key: string }> {
    const role = await tx.role.findUnique({
      where: { tenantId_key: { tenantId, key: roleKey } },
      select: { id: true, key: true },
    });
    if (role) {
      return role;
    }
    const fallback = await tx.role.findUnique({
      where: { tenantId_key: { tenantId, key: DEFAULT_ROLE_KEY } },
      select: { id: true, key: true },
    });
    if (!fallback) {
      throw scimError(500, 'Default role is not provisioned for this org');
    }
    return fallback;
  }

  /**
   * Derives the Landfall role key from a SCIM user's group(s): an explicit
   * admin-configured mapping (durable, `scimGroupRoleMapping`) wins; else a
   * group named after a system role (the `roleKeyForGroupName` convention,
   * unpersisted); else continue to the next group; falling through every
   * group yields the default role. Preserves the exact precedence order the
   * old in-memory implementation used (FR-010/FR-011).
   *
   * Runs INSIDE the caller's existing `withTenant` transaction (`tx`, S2) —
   * exactly one `findMany` covers every candidate group name, rather than one
   * lookup per group. If the lookup itself throws, this re-throws a SCIM-
   * shaped `503` (S1) BEFORE the caller's subsequent membership write, so a
   * transient DB blip can never silently downgrade a user to the default role.
   */
  private async resolveRoleKey(
    tx: DbClient,
    tenantId: string,
    groups: ScimGroupRef[] | undefined,
  ): Promise<string> {
    if (!groups || groups.length === 0) {
      return DEFAULT_ROLE_KEY;
    }
    const names = groups
      .map((group) =>
        (group.display ?? group.displayName ?? group.value ?? '')
          .toString()
          .trim()
          .toLowerCase(),
      )
      .filter((name): name is string => name.length > 0);
    if (names.length === 0) {
      return DEFAULT_ROLE_KEY;
    }

    let mappedByName: Map<string, string>;
    try {
      const rows = await tx.scimGroupRoleMapping.findMany({
        where: { tenantId, groupName: { in: names } },
        select: { groupName: true, roleKey: true },
      });
      mappedByName = new Map(rows.map((r) => [r.groupName, r.roleKey]));
    } catch {
      // Fail closed (S1): never let this land on a raw 500 or, worse, a
      // silent fallback to the default role. A real IdP's own retry logic
      // handles a 503.
      throw scimError(
        503,
        'SCIM role mapping lookup is temporarily unavailable; retry.',
      );
    }

    for (const name of names) {
      const mapped = mappedByName.get(name);
      if (mapped) {
        return mapped;
      }
      const asRole = this.roleKeyForGroupName(name);
      if (asRole !== DEFAULT_ROLE_KEY) {
        return asRole;
      }
    }
    return DEFAULT_ROLE_KEY;
  }

  /** Maps a group display name to a system role key (default role otherwise). */
  private roleKeyForGroupName(name: string): string {
    const normalized = name.trim().toLowerCase();
    const match = DEFAULT_SYSTEM_ROLE_KEYS.find((key) => key === normalized);
    return match ?? DEFAULT_ROLE_KEY;
  }

  /** Writes the OpenFGA org tuple (`admin` for admin roles, else `member`). */
  private async writeMemberTuple(
    tenantId: string,
    userId: string,
    roleKey: string | undefined,
  ): Promise<void> {
    const relation =
      roleKey !== undefined && ADMIN_ROLE_KEYS.has(roleKey)
        ? 'admin'
        : 'member';
    await this.authz.writeTuples([
      {
        user: userSubject(userId),
        relation,
        object: orgObject(tenantId),
      },
    ]);
  }

  /**
   * Deletes both org relations for a user. Each relation is deleted in its own
   * best-effort call so removing a non-existent tuple (e.g. deleting `admin`
   * when the user was only a `member`) cannot abort the deletion that matters.
   */
  private async clearOrgTuples(
    tenantId: string,
    userId: string,
  ): Promise<void> {
    const object = orgObject(tenantId);
    const subject = userSubject(userId);
    await this.authz.deleteTuples([
      { user: subject, relation: 'member', object },
    ]);
    await this.authz.deleteTuples([
      { user: subject, relation: 'admin', object },
    ]);
  }

  /** Parses a SCIM PatchOp into a desired active state and optional groups. */
  private parsePatch(patch: ScimPatchOp): {
    nextActive: boolean | undefined;
    nextGroups: ScimGroupRef[] | undefined;
  } {
    let nextActive: boolean | undefined;
    let nextGroups: ScimGroupRef[] | undefined;

    for (const op of patch.Operations ?? []) {
      if (typeof op !== 'object' || op === null) {
        continue;
      }
      const path = (op.path ?? '').toString().trim().toLowerCase();
      const value = op.value;

      if (path === 'active') {
        const coerced = coerceScimBoolean(value);
        if (coerced !== undefined) {
          nextActive = coerced;
        }
      } else if (path === 'groups') {
        nextGroups = Array.isArray(value)
          ? (value as ScimGroupRef[])
          : [value as ScimGroupRef];
      } else if (path === '' && typeof value === 'object' && value !== null) {
        // Pathless replace: the value is a partial resource.
        const record = value as Record<string, unknown>;
        if ('active' in record) {
          const coerced = coerceScimBoolean(record['active']);
          if (coerced !== undefined) {
            nextActive = coerced;
          }
        }
        if (Array.isArray(record['groups'])) {
          nextGroups = record['groups'] as ScimGroupRef[];
        }
      }
    }

    return { nextActive, nextGroups };
  }

  /** Builds a SCIM User resource from persisted state. */
  private toScimUser(
    org: ScimOrg,
    userId: string,
    email: string,
    status: string,
    roleKey: string | undefined,
  ): ScimUserResource {
    return {
      schemas: [SCIM_USER_SCHEMA],
      id: userId,
      userName: email,
      active: status === 'active',
      emails: [{ value: email, primary: true }],
      groups: roleKey ? [{ value: roleKey, display: roleKey }] : [],
      meta: {
        resourceType: 'User',
        location: `${this.scimBase(org)}/Users/${userId}`,
      },
    };
  }

  /** The SCIM base URL for `org` (used in resource `meta.location`). */
  private scimBase(org: ScimOrg): string {
    return `${this.config.publicBaseUrl}/scim/v2/${org.slug}`;
  }
}
