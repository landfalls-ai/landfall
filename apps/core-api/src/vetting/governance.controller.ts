// governance.controller.ts — the governance READ surface
// (specs/20260903-101046-shared-context-governance, T016;
// contracts/governance-view.md).
//
// Same guard stack as `admission.controller.ts`: SessionAuthGuard +
// PoliciesGuard, member-scoped, DEFAULT-DENY, audited by the global
// AuditInterceptor, tenant-isolated by `withTenant` RLS underneath. An
// incident-scoped edge/guest session passes both guards on this route exactly
// as it does on the claims routes — and that is intended: pull data is
// MEMBER-visible by spec. FR-018 forbids feeding the pull record to an AGENT
// (the two chokepoints in `context-filter.ts` and
// `realtime-vetting.filter.ts` do that), not showing it to the humans in the
// room; a responder holding an edge session is one of those humans.
//
// One route, one projection, returned as-is: `items` arrive already ordered by
// the fold (waiting by closeness-to-decision then age; in-context by entry
// time, newest first; then removed/rejected/withdrawn), and every actor is a
// display name, never a raw id (FR-022).
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { GovernanceService } from './governance.service';

@Controller('o/:slug/incidents/:incidentId/governance')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class GovernanceController {
  constructor(private readonly governance: GovernanceService) {}

  /** The Main Context: status, every item with its trail, the roster with
   * per-agent pull state, and the transitions — folded fresh from the timeline. */
  @Get()
  view(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.governance.view(slug, incidentId);
  }
}
