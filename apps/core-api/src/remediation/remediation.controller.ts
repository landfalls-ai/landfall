// remediation.controller.ts — the approval-gated remediation surface (feature 007).
// Same /o/:slug guard as incidents/dashboards/edge; audited globally. The
// proposer/approver/executor human is ALWAYS req.user.sub — an agent has no
// session and therefore cannot approve or execute (Constitution V).
import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { RemediationService } from './remediation.service';

interface ProposeBody {
  actionType: string;
  params?: Record<string, unknown>;
  description: string;
  dryRunPreview: string;
  // Feature 20260818 (incident-lifecycle-workflows): RemediationOrigin (the
  // shared lib type) also has 'workflow' now, but this HTTP-submitted body
  // deliberately does NOT accept it — 'workflow' is stamped only by
  // RemediationService.proposeAsSystem, called internally by
  // WorkflowStepRunnerService, never by a public request. Widening this DTO
  // to match would let any caller with propose access mislabel a proposal's
  // origin metadata; keeping it narrower here is the correct "kept in sync"
  // fix, not an oversight (senior review S9).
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
interface ApproveBody {
  version: string;
  /** T027 / FR-018a: the corroboration-gate override. Reachable from BOTH this
   * REST endpoint and the new `landfall remediation approve --override` CLI
   * subcommand (T030, cross-repo) — never from an MCP tool an agent could
   * invoke on its own initiative (research.md D6, Constitution Principle V). */
  override?: { reason: string };
}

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
    // T027 / Constitution Principle V: the override exists so a genuinely solo
    // human is never deadlocked by the gate — it must not become a second way
    // for an agent to approve its own uncorroborated proposal. An API-key/M2M
    // credential (feature 103) is a valid, human-issued credential for
    // ORDINARY approvals, but is refused here specifically: a plain approval
    // still requires genuine admission, and an override additionally requires
    // a live human decision, not a scripted one.
    if (body.override && req.user!.issuer === 'api-key') {
      throw new ForbiddenException({ error: 'override_requires_human_session' });
    }
    return this.remediation.approve(slug, incidentId, req.user!.sub, remediationId, body.version, body.override);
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
