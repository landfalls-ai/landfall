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

export const ADMIN_ROLE_KEYS = new Set(['owner', 'admin']);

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
