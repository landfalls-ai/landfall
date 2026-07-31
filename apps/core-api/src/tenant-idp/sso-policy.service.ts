// sso-policy.service.ts — feature 043, tasks T070, T071, T072.
// Contract: contracts/tenant-idp-admin.md § Organization SSO policy.
//
// The theme of this file is the single most common way this feature fails in
// the field: "we misconfigured our IdP and now nobody, including the person who
// could fix it, can get in." Every precondition here exists to make that state
// unreachable, and the owner break-glass path exists to make it recoverable
// even if it somehow were.

import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import type { RevokeAllSessionsView, SetSsoPolicy, SsoPolicyView } from '@landfall/contracts';

@Injectable()
export class SsoPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(tenantId: string): Promise<SsoPolicyView> {
    const org = await this.prisma.organization.findUnique({
      where: { id: tenantId },
      select: { ssoRequired: true, jitProvisioningEnabled: true, defaultRoleId: true },
    });
    if (!org) throw new NotFoundException({ error: 'not_found' });
    return {
      ssoRequired: org.ssoRequired,
      jitProvisioningEnabled: org.jitProvisioningEnabled,
      defaultRoleId: org.defaultRoleId,
      ownerBreakGlassAvailable: true,
    };
  }

  /**
   * Update the policy. Each precondition is a DISTINCT `409` so an admin knows
   * which one they tripped.
   */
  async update(
    tenantId: string,
    actorUserId: string,
    input: SetSsoPolicy,
  ): Promise<SsoPolicyView> {
    const org = await this.prisma.organization.findUnique({
      where: { id: tenantId },
      select: {
        ssoRequired: true,
        jitProvisioningEnabled: true,
        defaultRoleId: true,
        identityProvider: { select: { status: true, testedByUserId: true, testedAt: true } },
      },
    });
    if (!org) throw new NotFoundException({ error: 'not_found' });

    if (input.ssoRequired === true) {
      const provider = org.identityProvider;
      if (!provider || provider.status !== 'active') {
        throw new ConflictException(
          'Activate your identity provider before requiring SSO. Requiring it now would leave your members with no working sign-in.',
        );
      }
      // FR-042's "the admin has THEMSELVES completed a sign-in". An admin
      // acting on a colleague's test has not personally proven they can get
      // back in — and they are the person who would have to fix it.
      if (!provider.testedAt || provider.testedByUserId !== actorUserId) {
        throw new ConflictException(
          'Complete a test sign-in through your provider yourself before requiring SSO.',
        );
      }
    }

    const nextJit = input.jitProvisioningEnabled ?? org.jitProvisioningEnabled;
    const nextRole = input.defaultRoleId !== undefined ? input.defaultRoleId : org.defaultRoleId;
    if (nextJit) {
      if (!nextRole) {
        throw new ConflictException(
          'Set a default role before enabling just-in-time provisioning — without one, provisioning would create members with no permissions.',
        );
      }
      const verified = await this.prisma.tenantDomainClaim.count({
        where: { tenantId, status: 'verified' },
      });
      if (verified === 0) {
        throw new ConflictException(
          'Verify at least one email domain before enabling just-in-time provisioning. Without a verified domain there is nothing to restrict provisioning to.',
        );
      }
    }

    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({
        where: { id: tenantId },
        data: {
          ...(input.ssoRequired !== undefined ? { ssoRequired: input.ssoRequired } : {}),
          ...(input.jitProvisioningEnabled !== undefined
            ? { jitProvisioningEnabled: input.jitProvisioningEnabled }
            : {}),
          ...(input.defaultRoleId !== undefined ? { defaultRoleId: input.defaultRoleId } : {}),
        },
        select: { ssoRequired: true, jitProvisioningEnabled: true, defaultRoleId: true },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'tenant_idp.policy_changed',
      targetType: 'organization',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: { ...input },
    });

    return { ...updated, ownerBreakGlassAvailable: true };
  }

  /**
   * Revoke every session for the organization (FR-044) by bumping the
   * generation. Sessions whose `sgen` is now stale are refused on their next
   * request — no session-table scan, no per-request store lookup.
   */
  async revokeAllSessions(tenantId: string, actorUserId: string): Promise<RevokeAllSessionsView> {
    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({
        where: { id: tenantId },
        data: { sessionGeneration: { increment: 1 } },
        select: { sessionGeneration: true },
      }),
    );
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'auth.sessions_revoked',
      targetType: 'organization',
      targetId: tenantId,
      outcome: 'allowed',
      metadata: { sessionGeneration: updated.sessionGeneration },
    });
    return {
      revokedAt: new Date().toISOString(),
      sessionGeneration: updated.sessionGeneration,
    };
  }

  /**
   * Record a use of the owner's break-glass password path (FR-043).
   *
   * Called by the password login path when the organization requires SSO. The
   * path cannot be disabled — that is the point — so the control is that every
   * use is visible.
   */
  async auditBreakGlass(tenantId: string, ownerUserId: string): Promise<void> {
    await this.audit
      .record({
        tenantId,
        actorType: 'human',
        actorId: ownerUserId,
        action: 'auth.break_glass',
        targetType: 'organization',
        targetId: tenantId,
        outcome: 'allowed',
        metadata: {
          reason: 'owner password sign-in while the organization requires SSO',
        },
      })
      .catch(() => undefined);
  }
}
