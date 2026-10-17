// overview.controller.ts: GET /o/:slug/overview, the org home page in one read.
// Member-gated and tenant-scoped like every other org read; it adds no store
// and no write path, only composes four existing member reads.
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OverviewService } from './overview.service';
import type { OrgOverview } from './overview.model';

@Controller('o/:slug/overview')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  get(@Param('slug') slug: string, @OrgTenantId() tenantId: string): Promise<OrgOverview> {
    return this.overview.get(slug, tenantId);
  }
}
