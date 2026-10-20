// remediation.controller.ts — remediation SUGGESTIONS over REST (feature 007,
// redefined by 20260903-223324 suggest-only remediation; constitution v2.0.0,
// Principle V). A human member proposes; everyone reads. Landfall never approves
// or runs a remediation: the two routes that used to (approve, execute) answer
// 410 Gone with a message, because the released `landfall` CLI still calls them
// and must get a reason rather than a bare "Cannot POST". They append nothing.
import { Body, Controller, Get, GoneException, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { RemediationService } from './remediation.service';

interface ProposeBody {
  actionType: string;
  params?: Record<string, unknown>;
  description: string;
  dryRunPreview: string;
  origin?: 'war-room' | 'edge';
  agentInstanceId?: string;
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

export const REMEDIATION_NOT_EXECUTABLE = {
  error: 'remediation_not_executable',
  message:
    'Landfall suggests remediations but does not approve or run them. Apply the change outside Landfall, then record it as applied from the suggestion in the war room.',
} as const;

@Controller('o/:slug/incidents/:incidentId/remediation')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class RemediationController {
  constructor(private readonly remediation: RemediationService) {}

  @Post('proposals')
  @HttpCode(201)
  propose(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: ProposeBody, @Req() req: SessionRequest) {
    return this.remediation.propose(slug, incidentId, req.user!.sub, body);
  }

  /** Retired: Landfall does not approve remediations. Answers old clients, writes nothing. */
  @Post('proposals/:remediationId/approve')
  approveRetired() {
    throw new GoneException(REMEDIATION_NOT_EXECUTABLE);
  }

  /** Retired: Landfall does not run remediations. Answers old clients, writes nothing. */
  @Post('proposals/:remediationId/execute')
  executeRetired() {
    throw new GoneException(REMEDIATION_NOT_EXECUTABLE);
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
