import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import type { Organization } from '@landfall/contracts';
import type { OrgAdminView } from './org-admin';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { OrganizationsService } from './organizations.service';

/**
 * Tenant-scoped organization reads addressed by the path-based workspace slug
 * (`/o/{slug}`). Guarded by the native session guard; membership is enforced
 * in the service.
 */
@Controller('o/:slug')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  /** Get the organization for `slug` (404 if unknown, 403 if not a member). */
  @Get('organization')
  @UseGuards(SessionAuthGuard)
  async getOrganization(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<Organization> {
    return this.organizations.getBySlug(slug, req.user!.sub);
  }

  /**
   * Feature 20260904-091743: the organization's owners and admins by display
   * name, for the "organization settings are managed by your admins" page.
   * Any active member may read it; it exposes names only. Membership is
   * checked the way `getOrganization` checks it.
   */
  @Get('admins')
  @UseGuards(SessionAuthGuard)
  async listAdmins(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<OrgAdminView[]> {
    return this.organizations.listAdmins(slug, req.user!.sub);
  }
}
