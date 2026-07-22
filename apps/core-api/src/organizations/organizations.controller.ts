import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import type { Organization } from '@landfall/contracts';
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
}
