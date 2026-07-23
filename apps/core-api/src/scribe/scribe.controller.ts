// scribe.controller.ts — the postmortem surface (feature 008). Read-only draft +
// a human-saved snapshot. Same /o/:slug guard pattern; audited globally.
import { Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ScribeService } from './scribe.service';

@Controller('o/:slug/incidents/:incidentId/postmortem')
@UseGuards(SessionAuthGuard, PoliciesGuard)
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
}
