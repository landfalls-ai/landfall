// escalation-config.controller.ts — admin read/write of per-org escalation
// timeout + fallback responder list (feature 056, epic #191 "P0-2"). Mirrors
// oncall-egress.controller.ts's guard shape; GET is member-readable (any org
// member may see the current config), PUT is admin-only (FR-001/FR-019).
import { Body, Controller, Get, HttpCode, Param, Put, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { EscalationConfig } from '@landfall/oncall';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { EscalationConfigService } from './escalation-config.service';
import { EscalationApprovalService } from './escalation-approval.service';

@Controller('o/:slug/oncall/escalation-config')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class EscalationConfigController {
  constructor(
    private readonly config: EscalationConfigService,
    private readonly approvals: EscalationApprovalService,
  ) {}

  /** The org's current escalation configuration. Any org member may read
   * (overrides the controller's admin default — RequirePermission is a
   * method decorator here, per NestJS's getAllAndOverride). */
  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  get(@Param('slug') slug: string): Promise<EscalationConfig> {
    return this.config.get(slug);
  }

  /** Replace the org's escalation configuration (admin only). Because the
   * standing approval (escalation-approval.controller.ts) is content-bound to
   * this exact config, a write that actually changes content auto-invalidates
   * any existing approval — the response's `approvalStatus` tells the caller
   * which happened without a second round-trip. */
  @Put()
  @HttpCode(200)
  async set(
    @Param('slug') slug: string,
    @Body() body: EscalationConfig,
  ): Promise<EscalationConfig & { approvalStatus: 'invalidated' | 'unchanged' }> {
    const before = await this.approvals.getStatus(slug);
    const saved = await this.config.set(slug, body);
    const after = await this.approvals.getStatus(slug);
    const approvalStatus = before.valid && !after.valid ? 'invalidated' : 'unchanged';
    return { ...saved, approvalStatus };
  }
}
