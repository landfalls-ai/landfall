// org-admin.ts — the one implementation of "is this person an owner or admin
// of this organization" for the settings area (feature 20260904-091743).
//
// Moved out of `AuditQueryService.requireAdmin` so the audit read, the audit
// export and the admins list share it. Takes a RESOLVED `User.id`, never the
// raw session subject: for a Keycloak-issued session `sub` is the Keycloak
// subject, not the id `memberships.user_id` stores (`MeService.resolveUserId`
// is the resolver; `MeController.listOrganizations` shows the pattern).
//
// A refusal is recorded as a denied audit entry, the way the audit read has
// always recorded it. The invitations service uses `requireOrgAdmin` too, and
// SCIM shares `ADMIN_ROLE_KEYS`.
import { ForbiddenException } from '@nestjs/common';
import { withTenant, type PrismaService } from '@landfall/persistence';
import type { AuditService } from '@landfall/observability';
import type { SessionUser } from '../onboarding/session-auth.guard';

export const ADMIN_ROLE_KEYS = new Set(['owner', 'admin']);

/**
 * Role keys that read everything a member reads and write nothing on an
 * incident (issue #2408, specs/20261020-viewer-read-only). Enforced by
 * `ReadOnlyRoleGuard`, from the stored membership role. The authorization
 * model collapses every non-admin role into `member`, so this is the one place
 * the difference between a viewer and a responder is read.
 */
export const READ_ONLY_ROLE_KEYS = new Set(['viewer']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function isOrgAdmin(prisma: PrismaService, tenantId: string, userId: string): Promise<boolean> {
  const membership = await withTenant(prisma, tenantId, (tx) =>
    tx.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      include: { role: { select: { key: true } } },
    }),
  );
  const roleKey = membership?.role?.key;
  return membership?.status === 'active' && roleKey !== undefined && ADMIN_ROLE_KEYS.has(roleKey);
}

/**
 * The `User.id` a session speaks for, or `null` when it speaks for no user row.
 *
 * Two branches, the same split `MeService.resolveUserId` makes. A Keycloak
 * subject is external: it is resolved only through its identity row (provider
 * and subject together) and is never compared with a primary key. Any other
 * issuer (native, tenant OIDC, API key, and the edge session a share link
 * mints) is a credential Landfall minted, and its `sub` is already the
 * `User.id`. A guest session's subject is `guest:<uuid>`, which names no user:
 * it resolves to `null` without a query.
 *
 * A database error is not caught. A lookup that fails must not read as "this
 * person has no role", because the caller turns "no role" into "allowed".
 */
export async function resolveSessionUserId(
  prisma: PrismaService,
  user: Pick<SessionUser, 'sub' | 'issuer'>,
): Promise<string | null> {
  if (user.issuer === 'keycloak') {
    const identity = await prisma.userIdentity.findFirst({
      where: { provider: 'keycloak', subject: user.sub },
      select: { userId: true },
    });
    return identity?.userId ?? null;
  }
  return UUID_RE.test(user.sub) ? user.sub : null;
}

/**
 * The key of the caller's stored role in `tenantId` (`owner`, `admin`,
 * `responder`, `viewer`, ...), or `null` when the caller has no membership
 * there or the membership carries no role. A guest has no membership, so a
 * guest resolves to `null`; callers that restrict a role refuse only on a
 * match and let `null` through.
 */
export async function resolveMemberRoleKey(
  prisma: PrismaService,
  tenantId: string,
  user: Pick<SessionUser, 'sub' | 'issuer'>,
): Promise<string | null> {
  const userId = await resolveSessionUserId(prisma, user);
  if (!userId) return null;
  const membership = await withTenant(prisma, tenantId, (tx) =>
    tx.membership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      include: { role: { select: { key: true } } },
    }),
  );
  return membership?.role?.key ?? null;
}

/**
 * Throw 403 (and record the refusal under `action`) unless `userId` is an
 * active owner or admin of `tenantId`.
 */
export async function requireOrgAdmin(
  prisma: PrismaService,
  audit: AuditService,
  tenantId: string,
  userId: string,
  action: string,
  targetType = 'audit_log',
  message = 'You must be an owner or admin of this organization to do that',
): Promise<void> {
  if (await isOrgAdmin(prisma, tenantId, userId)) return;
  await audit.record({
    tenantId,
    actorType: 'human',
    actorId: userId,
    action,
    targetType,
    outcome: 'denied',
  });
  throw new ForbiddenException(message);
}

export interface OrgAdminView {
  displayName: string;
}

/** Display names of the organization's active owners and admins, sorted. Never a raw id. */
export async function listOrgAdmins(prisma: PrismaService, tenantId: string): Promise<OrgAdminView[]> {
  const rows = await withTenant(prisma, tenantId, (tx) =>
    tx.membership.findMany({
      where: { tenantId, status: 'active', role: { key: { in: [...ADMIN_ROLE_KEYS] } } },
      include: { user: { select: { displayName: true, email: true } } },
    }),
  );
  return rows
    .map((m) => ({ displayName: m.user.displayName?.trim() || m.user.email.split('@')[0] || 'an admin' }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}
