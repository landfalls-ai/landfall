// scribe.controller.ts — the postmortem surface (feature 008). Read-only draft +
// a human-saved snapshot. Same /o/:slug guard pattern; audited globally.
import { Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { ScribeService } from './scribe.service';

@Controller('o/:slug/incidents/:incidentId/postmortem')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class ScribeController {
  constructor(private readonly scribe: ScribeService) {}

  @Get()
  getDraft(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.scribe.getDraft(slug, incidentId);
  }

  @Post()
  @HttpCode(202)
  save(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.scribe.saveDraft(slug, incidentId, req.user!.sub);
  }

  /**
   * Export the record to a file and share it into the room (Landfall Edge T190;
   * FR-049). 201, matching `ArtifactsController.share` — because that is what
   * this IS: the response is an ordinary shared-artifact result, and the file
   * appears in the room's artifact list like any other.
   *
   * The sharer is ALWAYS the verified session subject, never the body — the same
   * rule every write route in this app follows.
   */
  @Post('export')
  @HttpCode(201)
  export(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.scribe.exportRecord(slug, incidentId, req.user!.sub);
  }
}
