// org-learning.controller.ts: contracts/rest.md section 2
// (specs/20261002-second-brain-learning-cycle, FR-024). The review of what the
// organization memory learned from one incident, read from the incident's
// postmortem. Member-gated, the same guard chain as the memory controllers.
import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { LearningStatusResponse } from '@landfall/contracts';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { isUuid } from '../common/is-uuid';
import { OrgLearningService } from './org-learning.service';

@Controller('o/:slug/incidents/:incidentId/learning')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class OrgLearningController {
  constructor(private readonly learning: OrgLearningService) {}

  /** `none` (never closed), `pending` (closed, the pass has not finished),
   * `complete` (with the review) or `empty` (the pass had nothing admitted to
   * learn from). 404s on an unknown incident, like every incident route. */
  @Get()
  async get(@Param('slug') slug: string, @OrgTenantId() tenantId: string, @Param('incidentId') incidentId: string): Promise<LearningStatusResponse> {
    if (!isUuid(incidentId)) throw new NotFoundException();
    return this.learning.getLearning(slug, tenantId, incidentId);
  }
}
