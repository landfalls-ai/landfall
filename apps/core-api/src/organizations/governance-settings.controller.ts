// governance-settings.controller.ts — the org-wide governance settings this
// feature adds (Main-Context Governance, feature 20260903-101046, FR-021;
// `contracts/governance-settings.md`). Two settings: how an agent is told that
// a main-context item it had pulled was voted out, and — feature
// 20260904-095747 (D2, FR-009, `contracts/admin-admit.md`) — whether admins
// may admit a waiting item directly (`adminAdmitEnabled`, default on). A third,
// specs/20260921-101054-war-room-chat-context (FR-021): `chatQuestionGraceMs`,
// how long a non-directed question waits for a human answer before Beacon
// takes the turn (`null` = the environment default). The admission gate's own
// mode keeps its existing route (`admission-policy.controller.ts`).
//
// Same OpenFGA-admin gate and the same global AuditInterceptor as the guest-join
// setting; PLUS a semantic `governance.settings.changed` audit row written by the
// service, so the audit view can answer "who changed it, from what" without
// decoding a PATCH URL (the `mcp.tool.call` precedent).
import { Body, Controller, Get, Param, Patch, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { GovernanceSettingsPatchSchema, type GovernanceSettingsPatch } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OrganizationsService, type GovernanceSettingsView } from './organizations.service';

@Controller('o/:slug/governance-settings')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class GovernanceSettingsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  get(@Param('slug') slug: string): Promise<GovernanceSettingsView> {
    return this.organizations.getGovernanceSettings(slug);
  }

  @Patch()
  patch(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(GovernanceSettingsPatchSchema)) body: GovernanceSettingsPatch,
    @Req() req: { user?: { sub?: string } },
  ): Promise<GovernanceSettingsView> {
    return this.organizations.setGovernanceSettings(slug, body, req.user?.sub ?? 'unknown');
  }
}
