// admission.controller.ts — the claim REST surface for the context-confidence
// fabric (feature 034, T015 + T027).
//
// Same guard pattern as the shipped vetting/incidents/edge controllers:
// SessionAuthGuard + PoliciesGuard, member-scoped, DEFAULT-DENY, audited by the
// global AuditInterceptor, tenant-isolated by `withTenant` RLS underneath.
//
// `humanActorId` is ALWAYS the verified session subject (`req.user.sub`) and is
// never taken from the body — the identity of a corroborator is load-bearing for
// the admission decision, so accepting a client's claim about who it is would
// hand an attacker the whole gate.
//
// Writes are rate-limited (@nestjs/throttler) ON TOP OF the
// one-active-position-per-participant rule (FR-021): the throttle bounds noise,
// but it is the distinct-actor counting in `quorum.ts` that makes a flood
// structurally incapable of admitting anything.
//
// ⚠️ Override is NOT human-gated "by construction". This header used to say
// there is no agent session so only a member reaches the handler; an
// incident-scoped edge session is exactly that, and passes both guards on these
// routes. It is now gated by an explicit check on the resolved actor
// (ParticipantActorService.assertHumanDecision) — see #249.
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { AdminAdmitBodySchema, type AdminAdmitBody } from '@landfall/contracts';
import type { ProvenanceRef } from '@landfall/vetting';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { AdmissionService } from './admission.service';
import { VerificationService } from './verification.service';

// `agentInstanceId` (#249): see the note in vetting.controller.ts — it is
// verified against this incident's edge grant, never trusted as an assertion.
interface StageBody {
  claimClass?: string;
  statement?: string;
  provenance?: ProvenanceRef[];
  descriptorRef?: string;
  contradicts?: number[];
  /** The proposer's STATED confidence in [0,1] (Main-Context Governance
   * FR-004). Display only — admission never reads it. */
  confidence?: number;
  agentInstanceId?: string;
}
interface PositionBody { position?: string; reason?: string; agentInstanceId?: string }
interface WithdrawBody { agentInstanceId?: string }
interface OverrideBody { decision?: string; reason?: string; agentInstanceId?: string }
interface TightenBody { bars?: Record<string, unknown>; reason?: string; agentInstanceId?: string }
interface AutonomousModeEnableBody { reason?: string; agentInstanceId?: string }
interface AutonomousModeDisableBody { agentInstanceId?: string }

@Controller('o/:slug/incidents/:incidentId/claims')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class AdmissionController {
  constructor(
    private readonly admission: AdmissionService,
    private readonly verification: VerificationService,
  ) {}

  /** STAGE a claim. It enters the staging area — not the feed, and not any other
   * participant's agent context — until it earns admission. */
  @Post()
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  stage(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: StageBody, @Req() req: SessionRequest) {
    return this.admission.stage(slug, incidentId, req.user!.sub, body);
  }

  /** CORROBORATE or CONTEST a staged claim. One active position per participant. */
  @Post(':seq/position')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  position(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Body() body: PositionBody,
    @Req() req: SessionRequest,
  ) {
    return this.admission.position(slug, incidentId, req.user!.sub, seq, body);
  }

  /** Ask the PLATFORM to re-resolve this claim's descriptor. The result is
   * whatever the credential-proxied read returns — the caller cannot supply it. */
  @Post(':seq/verify')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verify(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('seq', ParseIntPipe) seq: number) {
    return this.verification.verify(slug, incidentId, seq);
  }

  /** WITHDRAW — author only, enforced server-side against the staging event. */
  @Post(':seq/withdraw')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  withdraw(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Body() body: WithdrawBody,
    @Req() req: SessionRequest,
  ) {
    return this.admission.withdraw(slug, incidentId, req.user!.sub, seq, body?.agentInstanceId);
  }

  /** HUMAN OVERRIDE in either direction — beats the computed decision (FR-009).
   * `demote` is a member decision; `admit` is refused for non-admins inside
   * the service (see `adminAdmit` below). */
  @Post(':seq/override')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  override(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Body() body: OverrideBody,
    @Req() req: SessionRequest,
  ) {
    return this.admission.override(slug, incidentId, req.user!.sub, seq, body);
  }

  /**
   * ADMIN ADMIT (feature 20260904-095747, D2 / FR-007; `contracts/admin-admit.md`):
   * an organization admin admits a waiting item directly, with a required
   * reason. A DEDICATED route so the guard is declarative (constitution II):
   * the method-level `admin` requirement overrides the class-level `member` —
   * `PoliciesGuard` reads `@RequirePermission` with
   * `getAllAndOverride([handler, class])` — and an incident-scoped edge
   * session can never satisfy it (`EDGE_SATISFIABLE_RELATIONS` is
   * `['member']`). The org owner is written as FGA `admin`, so "owner or
   * admin" is this one relation. The SAME relation is asserted again inside
   * `AdmissionService.override`'s admit branch, so the legacy
   * `/override { decision: 'admit' }` route above (class-level `member`) is
   * admin-only too. Whether the control exists at all is the org setting the
   * service checks (FR-009): a 409 here names it.
   */
  @Post(':seq/admit')
  @HttpCode(202)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  adminAdmit(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('seq', ParseIntPipe) seq: number,
    @Body(new ZodValidationPipe(AdminAdmitBodySchema)) body: AdminAdmitBody,
    @Req() req: SessionRequest,
  ) {
    return this.admission.override(slug, incidentId, req.user!.sub, seq, { decision: 'admit', reason: body.reason });
  }

  /** Tighten THIS engagement's bars. Stricter only — loosening is ignored. */
  @Post('policy/tighten')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  tighten(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: TightenBody, @Req() req: SessionRequest) {
    return this.admission.tighten(slug, incidentId, req.user!.sub, body);
  }

  /**
   * ENABLE autonomous mode (feature 20260920-132909, US2). Bar-weakening, so
   * this is gated inside the service at the SAME tier as
   * `override({decision:'admit'})` (`assertHumanDecision` + `assertOrgAdmin`)
   * — an edge session can satisfy this controller's class-level `member`
   * requirement but can never satisfy `admin`.
   */
  @Post('autonomous-mode/enable')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  enableAutonomousMode(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: AutonomousModeEnableBody,
    @Req() req: SessionRequest,
  ) {
    return this.admission.enableAutonomousMode(slug, incidentId, req.user!.sub, body);
  }

  /**
   * DISABLE autonomous mode. Any human/member may do this regardless of
   * admin status — disabling only ever restores the stricter default.
   */
  @Post('autonomous-mode/disable')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  disableAutonomousMode(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: AutonomousModeDisableBody,
    @Req() req: SessionRequest,
  ) {
    return this.admission.disableAutonomousMode(slug, incidentId, req.user!.sub, body);
  }

  /** READ the claims projection (staging area + admitted set + pending count). */
  @Get()
  list(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.admission.getClaims(slug, incidentId);
  }

  /** "Why is this here?" (FR-022) for an admitted claim; the actionable
   * shortfall (FR-023) for a staged one. Read-only, guarded, tenant-isolated. */
  @Get(':seq/explanation')
  explanation(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Param('seq', ParseIntPipe) seq: number) {
    return this.admission.getExplanation(slug, incidentId, seq);
  }
}
