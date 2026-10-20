// follow-ups.controller.ts: specs/20261017-120818-jira-follow-ups (contracts/http.md).
// Under the incident, the CommsController guard stack: any member of the
// organization (OpenFGA via PoliciesGuard), and another organization's incident
// is a 404 from the timeline read. Every write is a person's act: an
// incident-scoped edge or guest session (an agent, or a guest the server cannot
// tell from one) may read the list but never write, and never push to Jira.
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  CreateFollowUpSchema,
  UpdateFollowUpSchema,
  type CreateFollowUp,
  type FollowUpList,
  type FollowUpPushResult,
  type FollowUpViewDto,
  type UpdateFollowUp,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { FollowUpsService } from './follow-ups.service';

/** The member behind a write. Refuses an edge/guest session. */
function memberOf(req: SessionRequest): string {
  if (!req.user || req.user.edge) throw new ForbiddenException('follow-ups are changed by members, not by an incident-scoped session');
  return req.user.sub;
}

@Controller('o/:slug/incidents/:incidentId/follow-ups')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  /** Follow-ups, candidates and whether a push is possible. Writes nothing. */
  @Get()
  list(@Param('slug') slug: string, @Param('incidentId', ParseUUIDPipe) incidentId: string): Promise<FollowUpList> {
    return this.followUps.list(slug, incidentId);
  }

  @Post()
  @HttpCode(201)
  create(
    @Param('slug') slug: string,
    @Param('incidentId', ParseUUIDPipe) incidentId: string,
    @Body(new ZodValidationPipe(CreateFollowUpSchema)) body: CreateFollowUp,
    @Req() req: SessionRequest,
  ): Promise<FollowUpViewDto> {
    return this.followUps.create(slug, incidentId, memberOf(req), body);
  }

  @Patch(':followUpId')
  update(
    @Param('slug') slug: string,
    @Param('incidentId', ParseUUIDPipe) incidentId: string,
    @Param('followUpId', ParseUUIDPipe) followUpId: string,
    @Body(new ZodValidationPipe(UpdateFollowUpSchema)) body: UpdateFollowUp,
    @Req() req: SessionRequest,
  ): Promise<FollowUpViewDto> {
    return this.followUps.update(slug, incidentId, memberOf(req), followUpId, body);
  }

  @Post('candidates/:candidateKey/dismiss')
  @HttpCode(204)
  async dismiss(
    @Param('slug') slug: string,
    @Param('incidentId', ParseUUIDPipe) incidentId: string,
    @Param('candidateKey') candidateKey: string,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.followUps.dismissCandidate(slug, incidentId, memberOf(req), candidateKey);
  }

  /**
   * Create the follow-up's Jira issue: one deliberate click by this member,
   * approved as this member through the comms gate (research R4). 200 linked,
   * 202 in progress, 409 already linked or not allowed, 502 Jira failed.
   * Throttled (review finding 16).
   */
  @Post(':followUpId/jira')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async push(
    @Param('slug') slug: string,
    @Param('incidentId', ParseUUIDPipe) incidentId: string,
    @Param('followUpId', ParseUUIDPipe) followUpId: string,
    @Req() req: SessionRequest,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ): Promise<FollowUpPushResult> {
    const result = await this.followUps.pushToJira(slug, incidentId, followUpId, memberOf(req));
    res.status(result.status === 'in-progress' ? 202 : 200);
    return result;
  }
}
