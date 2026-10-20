// vetting.controller.ts — the confidence & context-vetting REST surface
// (feature 029). Same /o/:slug guard pattern as the incidents/edge/diagnosis
// controllers: SessionAuthGuard + PoliciesGuard, member-scoped, audited by the
// global AuditInterceptor. humanActorId is ALWAYS the verified session subject
// (req.user.sub) — never taken from the body.
//
// ⚠️ This header used to end "Restore/override are human-gated by construction
// (there is no agent session; only a member reaches these handlers)." That was
// false, and had been since feature 021: an incident-scoped EDGE session passes
// both guards on these routes (SessionAuthGuard pins it to its one incident, and
// PoliciesGuard honours an incident-scoped session as a participant grant), so an
// edge agent could already reach restore and override — and have the reversal
// recorded as its owner's human decision. The gate is now an actual check on the
// resolved actor (ParticipantActorService), not an assumption about who can
// arrive here.
// Writes are additionally rate-limited (@nestjs/throttler) on top of the
// one-active-vote-per-voter rule, so a flood can never unilaterally quarantine.
import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { VettingService } from './vetting.service';

/**
 * `agentInstanceId` (#249) is the ONE field on these bodies that says anything
 * about who is acting, and it is not an identity claim: the service checks it
 * against this incident's `edge.participant.joined` grant, so an id that was
 * never issued — or was issued to another human, or on another incident — is
 * refused rather than believed. Everything else about the actor (the human, the
 * display name, the kind) is still derived server-side and is still unspoofable.
 */
interface FlagBody { targetSeq: number; targetKind?: string; reason?: string; agentInstanceId?: string }
interface VoteBody { targetSeq: number; stance?: string; reason?: string; agentInstanceId?: string }
interface RestoreBody { targetSeq: number; reason?: string; agentInstanceId?: string }
interface OverrideBody { targetSeq: number; decision?: string; reason?: string; agentInstanceId?: string }
interface PathVoteBody { pathId?: string; label?: string; confidence?: number; agentInstanceId?: string }

@Controller('o/:slug/incidents/:incidentId/vetting')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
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

  /**
   * READ what is waiting on the CALLER (story #203 / task #250) — staged claims
   * awaiting their position, their own context the room has since flagged, and
   * their claims nearing the decay deadline.
   *
   * The participant is `req.user.sub`, the verified session subject, and there
   * is deliberately no way to ask for anyone else's queue: the same rule the
   * writes on this controller follow, for a stronger reason here, since this
   * one is a READ of another participant's attention.
   *
   * Serves web and bridge from one route — an incident-scoped edge session
   * reaches this handler exactly as a member's does.
   *
   * `agentInstanceId` (#252) is the GET analogue of the field #249 added to the
   * writes on this controller, and it is subject to the same check: it is
   * verified against this incident's `edge.participant.joined` grant, so an id
   * that was never issued — or was issued to another human, or on another
   * incident — is REFUSED rather than believed. It never widens what can be
   * read; it narrows the queue from the owning human's to the agent's own, so
   * an edge agent is told what IT must still vote on rather than what its human
   * must. Absent, the behaviour is byte-identical to before this parameter
   * existed.
   *
   * Answering as the agent also holds it to the admission gate (2026-09-29):
   * a teammate's staged claim reaches it as a count in `waitingForPeople`,
   * never as a statement. See `VettingService.getAttention`.
   */
  @Get('attention')
  attention(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    return this.vetting.getAttention(slug, incidentId, req.user!.sub, agentInstanceId);
  }

  @Get('paths')
  paths(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.vetting.getPaths(slug, incidentId);
  }

  /**
   * Feature 20260812-010632 (US4/T042): is this edge investigator's recent
   * read history drifting from the room's established root cause? The
   * consumer (`external/landfall-cli/src/attention.mjs`, T043, cross-repo)
   * merely renders this read as a tier-0 piggyback line — it never re-derives
   * room truth locally (FR-023). `agentInstanceId` uses the exact same
   * verified-grant narrowing as `attention` above (#252) — required here,
   * since there is no meaningful room-wide divergence, only a per-investigator
   * one; absent, `getDivergence` answers `{diverging:false}` rather than
   * guessing whose read history to score.
   */
  @Get('divergence')
  divergence(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    return this.vetting.getDivergence(slug, incidentId, req.user!.sub, agentInstanceId);
  }

  /** The main room feed with quarantined items hidden into an under-review area
   * (hide-not-delete). The web renders `feed`; `underReview` is the labeled area. */
  @Get('feed')
  feed(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.vetting.getFeed(slug, incidentId);
  }
}

