// vetting.controller.ts — the confidence & context-vetting REST surface
// (feature 029). Same /o/:slug guard pattern as the incidents/edge/diagnosis
// controllers: SessionAuthGuard + PoliciesGuard, member-scoped, audited by the
// global AuditInterceptor. humanActorId is ALWAYS the verified session subject
// (req.user.sub) — never taken from the body. Restore/override are human-gated by
// construction (there is no agent session; only a member reaches these handlers).
// Writes are additionally rate-limited (@nestjs/throttler) on top of the
// one-active-vote-per-voter rule, so a flood can never unilaterally quarantine.
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { VettingService } from './vetting.service';

interface FlagBody { targetSeq: number; targetKind?: string; reason?: string }
interface VoteBody { targetSeq: number; stance?: string }
interface RestoreBody { targetSeq: number; reason?: string }
interface OverrideBody { targetSeq: number; decision?: string; reason?: string }
interface PathVoteBody { pathId?: string; label?: string; confidence?: number }

@Controller('o/:slug/incidents/:incidentId/vetting')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class VettingController {
  constructor(private readonly vetting: VettingService) {}

  @Post('flag')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  flag(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: FlagBody, @Req() req: SessionRequest) {
    return this.vetting.flag(slug, incidentId, req.user!.sub, body);
  }

  @Post('vote')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  vote(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: VoteBody, @Req() req: SessionRequest) {
    return this.vetting.vote(slug, incidentId, req.user!.sub, body);
  }

  @Post('restore')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  restore(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: RestoreBody, @Req() req: SessionRequest) {
    return this.vetting.restore(slug, incidentId, req.user!.sub, body);
  }

  @Post('override')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  override(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: OverrideBody, @Req() req: SessionRequest) {
    return this.vetting.override(slug, incidentId, req.user!.sub, body);
  }

  @Post('path')
  @HttpCode(202)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  path(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: PathVoteBody, @Req() req: SessionRequest) {
    return this.vetting.pathVote(slug, incidentId, req.user!.sub, body);
  }

  @Get()
  get(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.vetting.getVetting(slug, incidentId);
  }

  @Get('paths')
  paths(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.vetting.getPaths(slug, incidentId);
  }

  /** The main room feed with quarantined items hidden into an under-review area
   * (hide-not-delete). The web renders `feed`; `underReview` is the labeled area. */
  @Get('feed')
  feed(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.vetting.getFeed(slug, incidentId);
  }
}

