import { Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { DiagnosisService } from './diagnosis.service';

@Controller('o/:slug/incidents/:incidentId')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class DiagnosisController {
  constructor(private readonly diagnosis: DiagnosisService) {}

  @Post('diagnose')
  @HttpCode(202)
  async diagnose(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.diagnosis.startRun(slug, incidentId, req.user!.sub);
  }
}
