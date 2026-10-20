// artifact-grants.controller.ts — 20260825-service-extraction-roadmap US5:
// the presigned direct-upload surface (contracts/artifact-grants.md). Mounted
// ONLY when ARTIFACT_DIRECT_UPLOAD_ENABLED='true' (ArtifactsModule.register()
// — the routes do not exist when off, the house kill-switch posture). Same
// guard stack as every artifact route; the base64 path is untouched and
// remains the CLI/edge contract.
import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { ArtifactsService } from './artifacts.service';

@Controller('o/:slug/incidents/:incidentId/artifacts')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class ArtifactGrantsController {
  constructor(private readonly artifacts: ArtifactsService) {}

  /** Issue a single-use presigned PUT grant (201). */
  @Post('grant')
  @HttpCode(201)
  async grant(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: { filename?: unknown; contentType?: unknown; sizeBytes?: unknown; sha256?: unknown },
    @Req() req: SessionRequest,
  ) {
    return this.artifacts.issueGrant(slug, incidentId, req.user!.sub, body ?? {});
  }

  /** Consume a grant: verify the uploaded object, append artifact.shared (201). */
  @Post('finalize')
  @HttpCode(201)
  async finalize(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: { grantId?: unknown },
    @Req() req: SessionRequest,
  ) {
    return this.artifacts.finalizeGrant(slug, incidentId, req.user!.sub, body?.grantId);
  }
}
