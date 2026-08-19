// escalation-approval.controller.ts — admin grant/revoke of the org's standing
// escalation-policy approval (feature 056/story #211, epic #191 "P0-2"). GET
// is member-readable (FR-020); POST/DELETE are admin-only (FR-001/FR-003/
// FR-018). Audited automatically by the global AuditInterceptor on the
// state-changing methods (research.md R6) — actorName/policyVersion are
// stored on the approval row itself since the interceptor never captures a
// request body.
import { Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import type { StandingApprovalStatus } from '@landfall/oncall';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { EscalationApprovalService, type EscalationApprovalHistoryEntry } from './escalation-approval.service';

@Controller('o/:slug/oncall/escalation-approval')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class EscalationApprovalController {
  constructor(private readonly approvals: EscalationApprovalService) {}

  /** Current validity + full grant/revoke history. Any org member may read. */
  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  status(@Param('slug') slug: string): Promise<StandingApprovalStatus & { history: EscalationApprovalHistoryEntry[] }> {
    return this.approvals.getStatus(slug);
  }

  /** Grant a standing approval for the org's CURRENT escalation config
   * (computed server-side; no body accepted — see EscalationApprovalService). */
  @Post()
  @HttpCode(201)
  grant(@Param('slug') slug: string, @Req() req: SessionRequest): Promise<StandingApprovalStatus> {
    return this.approvals.grant(slug, req.user!.sub);
  }

  /** Revoke the standing approval. Idempotent. */
  @Delete()
  @HttpCode(200)
  revoke(@Param('slug') slug: string, @Req() req: SessionRequest): Promise<StandingApprovalStatus> {
    return this.approvals.revoke(slug, req.user!.sub);
  }
}
