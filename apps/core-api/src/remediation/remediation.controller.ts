// remediation.controller.ts — the approval-gated remediation surface (feature 007).
// Same /o/:slug guard as incidents/dashboards/edge; audited globally. The
// proposer/approver/executor human is ALWAYS req.user.sub — an agent has no
// session and therefore cannot approve or execute (Constitution V).
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { RemediationService } from './remediation.service';

interface ProposeBody {
  actionType: string;
  params?: Record<string, unknown>;
  description: string;
  dryRunPreview: string;
  origin?: 'war-room' | 'edge';
  agentInstanceId?: string;
  // feature 027: optional dual-track tag + track metadata (carried verbatim onto
  // the proposal event; approve/execute are unchanged).
  track?: 'fast-stabilization' | 'production-mitigation';
  kind?: 'action' | 'none';
  temporary?: boolean;
  blastRadius?: string;
  undo?: string;
  followUpMitigationId?: string;
  rootCause?: string;
  rootCauseConfidence?: number;
  rootCauseUndetermined?: boolean;
  stableFix?: string;
}
interface ApproveBody { version: string }

@Controller('o/:slug/incidents/:incidentId/remediation')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class RemediationController {
  constructor(private readonly remediation: RemediationService) {}

  @Post('proposals')
  @HttpCode(201)
  propose(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: ProposeBody, @Req() req: SessionRequest) {
    return this.remediation.propose(slug, incidentId, req.user!.sub, body);
  }

  @Post('proposals/:remediationId/approve')
  @HttpCode(202)
  approve(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('remediationId') remediationId: string, @Body() body: ApproveBody, @Req() req: SessionRequest) {
    return this.remediation.approve(slug, incidentId, req.user!.sub, remediationId, body.version);
  }

  @Post('proposals/:remediationId/execute')
  @HttpCode(202)
  execute(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('remediationId') remediationId: string, @Req() req: SessionRequest) {
    return this.remediation.execute(slug, incidentId, req.user!.sub, remediationId);
  }

  @Get('proposals')
  list(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.remediation.list(slug, incidentId);
  }

  /** feature 027: the two remediation tracks (fast fix + durable mitigation),
   * read-only projection; incident-scoped + tenant-isolated via the same guards. */
  @Get('tracks')
  tracks(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.remediation.tracks(slug, incidentId);
  }
}
