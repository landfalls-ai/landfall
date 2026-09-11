// members.controller.ts — specs/20260911-153730-org-signin-dashboard
// (research.md R5b, contracts/core-api-endpoints.md §4).
//
// The team/member directory: EVERY active member, not just owners/admins —
// broader than `organizations.controller.ts`'s existing `GET /o/:slug/admins`
// (admins-only) and `GET /o/:slug/invitations` (pending-only), and neither
// of those routes' data is reused here since both answer a narrower
// question. Gated by the SAME OpenFGA `member`-on-`organization` stack
// `IncidentsController`/`PostmortemsController` use — deliberately the
// stronger of this codebase's two org-read patterns, not the weaker
// plain-RBAC check `organizations.controller.ts`'s own routes use — so the
// dashboard's three surfaces share one authorization story (research.md R5).
//
// NO EMAIL in the response — `spec.md`'s own Assumptions define the
// directory as "who is in the organization and their role", and
// `org-admin.ts`'s existing `listOrgAdmins()` already established this exact
// narrowing ("exposes names only") for the admins route; this one matches it
// rather than reversing it.
import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';

export interface MemberSummary {
  userId: string;
  displayName: string;
  role: string;
}

@Controller('o/:slug/members')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class MembersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Param('slug') slug: string): Promise<{ items: MemberSummary[] }> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);

    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findMany({
        where: { tenantId, status: 'active' },
        include: { user: { select: { id: true, displayName: true, email: true } }, role: { select: { key: true } } },
      }),
    );

    const items: MemberSummary[] = rows
      .map((m) => ({
        userId: m.user.id,
        // Same fallback `org-admin.ts`'s `listOrgAdmins()` already uses —
        // never the raw email itself, only its local part, since email is
        // deliberately excluded from this response entirely.
        displayName: m.user.displayName?.trim() || m.user.email.split('@')[0] || 'a member',
        role: m.role?.key ?? 'member',
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    return { items };
  }
}
