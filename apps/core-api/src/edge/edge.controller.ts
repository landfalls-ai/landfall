// edge.controller.ts — the edge-consolidation REST surface (feature 006). The
// Edge Bridge (landfall serve, follow-up) calls these; humanActorId is ALWAYS the
// verified session subject, never the body. Same /o/:slug guard pattern as the
// incidents/dashboards controllers; audited by the global AuditInterceptor.
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  AgentSignalSchema,
  ClaimLineSchema,
  HumanVoteSchema,
  IdempotencyKeySchema,
  OpenProposalSchema,
  ReleaseLineSchema,
  RuleOutLineSchema,
  WithdrawProposalSchema,
} from '@landfall/contracts';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { AllowReadOnlyRole, ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { ParticipantActorService } from '../vetting/participant-actor.service';
import { EdgeService } from './edge.service';
import { EdgeShareService } from './edge-share.service';
import { LineClaimsService } from './line-claims.service';
import { ProposalsService } from './proposals.service';
import { RoomStateService } from './room-state.port';
import { channelFromHeaders } from './context-pull.service';

interface JoinBody { edgeAgentLabel?: string }
interface HeartbeatBody { agentInstanceId: string; doing?: string }
interface LeaveBody { agentInstanceId: string }
/**
 * `idempotencyKey` (Landfall Edge T035, `contracts/control-plane.md` §4.2) —
 * CLIENT-supplied, so a retry after a timeout lands as the SAME entry rather
 * than a second one. Optional on the wire because FR-032 keeps the shipped CLI
 * unmodified and it does not send one; see `EdgeService.append`'s doc comment
 * for why that is a compatibility decision rather than a half-measure.
 */
interface ContributeBody {
  agentInstanceId: string;
  kind: string;
  idempotencyKey?: string;
  [k: string]: unknown;
}

/**
 * Feature 20260921-101054 (research.md R1, `contracts/http.md`): a browser
 * tab's presence identity. Generated per tab by the client; bounded and
 * bare so it can sit inside an `agentInstanceId` (`web:<sub>:<tabId>`) and a
 * Redis hash field without escaping.
 */
const WebPresenceBodySchema = z
  .object({ tabId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'tabId must be a bare identifier') })
  .strict();
type WebPresenceBody = z.infer<typeof WebPresenceBodySchema>;

@Controller('o/:slug/incidents/:incidentId/edge')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class EdgeController {
  constructor(
    private readonly edge: EdgeService,
    private readonly share: EdgeShareService,
    private readonly roomState: RoomStateService,
    private readonly lineClaims: LineClaimsService,
    private readonly proposals: ProposalsService,
    private readonly actors: ParticipantActorService,
  ) {}

  /** Mint the agent "magic link" (single-use join ticket + instruction block) — 021. */
  @Post('share-link')
  @HttpCode(201)
  shareLink(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    return this.share.mint(slug, incidentId, req.user!);
  }

  @Post('join')
  @HttpCode(201)
  join(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: JoinBody, @Req() req: SessionRequest) {
    return this.edge.join(slug, incidentId, req.user!.sub, body.edgeAgentLabel);
  }

  @Post('heartbeat')
  @HttpCode(202)
  heartbeat(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: HeartbeatBody, @Req() req: SessionRequest) {
    return this.edge.heartbeat(slug, incidentId, req.user!.sub, body.agentInstanceId, body.doing);
  }

  @Post('leave')
  @HttpCode(202)
  leave(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: LeaveBody, @Req() req: SessionRequest) {
    return this.edge.leave(slug, incidentId, req.user!.sub, body.agentInstanceId);
  }

  @Post('contributions')
  @HttpCode(202)
  contribute(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: ContributeBody, @Req() req: SessionRequest) {
    // `idempotencyKey` is destructured OUT of the contribution body on purpose:
    // it is transport metadata, not part of the entry, and letting it fall into
    // `rest` would put a client-chosen string on the timeline payload.
    const { agentInstanceId, kind, idempotencyKey, ...rest } = body;
    if (idempotencyKey !== undefined && !IdempotencyKeySchema.safeParse(idempotencyKey).success) {
      // Validated against the SAME schema the Edge daemon builds its key with
      // (`libs/contracts`' `IdempotencyKeySchema`), so the two ends cannot
      // disagree about what a key is. A rejected key is a 400 rather than a
      // silently-ignored field: a caller whose key was dropped believes it has
      // retry protection it does not have.
      throw new BadRequestException(
        'idempotencyKey must be a bare identifier of 8-128 characters: no whitespace, no shell metacharacters',
      );
    }
    return this.edge.contribute(slug, incidentId, req.user!.sub, agentInstanceId, kind, rest, idempotencyKey);
  }

  @Get('presence')
  presence(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.edge.getPresence(slug, incidentId);
  }

  /**
   * Web viewer presence (feature 20260921-101054, FR-001/FR-002, research.md
   * R1). A browser tab heartbeats every 30 s and beacons `leave` on unload;
   * both are ephemeral writes through the same store the edge heartbeat uses,
   * never a durable event. `humanActorId` is the verified session subject; the
   * body names only the tab. 204: nothing to return, the room learns through
   * `presence.updated`.
   *
   * Open to a read-only role (`@AllowReadOnlyRole()`): a viewer's open tab is
   * presence, not a change to the incident.
   */
  @Post('presence/heartbeat')
  @AllowReadOnlyRole()
  @HttpCode(204)
  async webPresenceHeartbeat(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body(new ZodValidationPipe(WebPresenceBodySchema)) body: WebPresenceBody,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.edge.webHeartbeat(slug, incidentId, req.user!.sub, body.tabId);
  }

  @Post('presence/leave')
  @AllowReadOnlyRole()
  @HttpCode(204)
  async webPresenceLeave(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body(new ZodValidationPipe(WebPresenceBodySchema)) body: WebPresenceBody,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.edge.webLeave(slug, incidentId, req.user!.sub, body.tabId);
  }

  @Get('summary')
  summary(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.edge.getSummary(slug, incidentId);
  }

  /**
   * The war-room context frame (feature 116, US1, FR-003/FR-004):
   * title/severity/status, an established-vs-open brief, and current
   * participants — in one call, replacing what `join_war_room`/`get_brief`
   * render today (a bare event-type count). Same guard stack as every other
   * route on this controller; controller does zero logic (mirrors
   * `vetting.controller.ts`'s `divergence` route shape exactly) —
   * `RoomStateService.readFrame` composes the timeline, the gate, and presence.
   */
  @Get('context/frame')
  contextFrame(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    // Main-Context Governance (FR-014): an OPTIONAL `agentInstanceId`, verified
    // against this incident's join grant exactly as `contextDelta` below does,
    // makes this an agent's read and records a pull. Absent, it is a human read
    // and records nothing. The channel comes from the companion's advisory
    // header (`x-landfall-client`) — labeling only, see `channelFromHeaders`.
    return this.roomState.readFrame(slug, incidentId, req.user!.sub, agentInstanceId, channelFromHeaders(req.headers));
  }

  /**
   * What changed since `sinceVersion` (feature 116, US2, FR-006/FR-007/FR-008),
   * classified into addressed / substantive / routine-counted-only — replacing
   * today's "newest 5, rest counted" rule. `agentInstanceId` is verified
   * against this incident's join grant, the SAME #249/#252 discipline
   * `vetting.controller.ts`'s `divergence` route already uses; a plain member
   * session omits it.
   */
  @Get('context/delta')
  contextDelta(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('sinceVersion') sinceVersion: string | undefined,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    const since = Number.isFinite(Number(sinceVersion)) ? Number(sinceVersion) : 0;
    return this.roomState.readDelta(slug, incidentId, req.user!.sub, agentInstanceId, since, channelFromHeaders(req.headers));
  }

  // ---- line claims (Landfall Edge T051/T052, FR-007/FR-029) ----------------
  //
  // ⚠️ `LineClaim`, NOT `Claim`. `libs/vetting`'s `Claim` is an evidentiary
  // assertion with states `staged | admitted | withdrawn`; this is exclusive
  // ownership of a line of WORK. Both appear in the same post-incident record,
  // so the names are kept apart deliberately (`data-model.md` §5).
  //
  // Same guard stack as every other route here, and `humanActorId` is ALWAYS
  // `req.user.sub` — the request body is `.strict()` and has nowhere to name an
  // actor, so a body that tries is a 400 rather than a quietly-ignored claim.

  /** Claim a line of investigation. Returns `claimed`, or a LOSING OUTCOME
   * naming the current holder — FR-029 requires both parties be informed, and a
   * thrown 409 informs only one of them (and tells them the wrong thing). */
  @Post('lines')
  @HttpCode(201)
  async claimLine(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: unknown,
    @Req() req: SessionRequest,
  ) {
    const parsed = ClaimLineSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'lineKey must be a lowercase bare identifier and label must be a single line of text',
      );
    }
    // Resolved through the ONE place that decides who is speaking (#249): an
    // `agentInstanceId` is checked against this incident's join grant rather
    // than believed, and a plain member session resolves to the human path.
    const actor = await this.actors.resolve(slug, incidentId, req.user!.sub);
    return this.lineClaims.claim(slug, incidentId, actor, {
      lineKey: parsed.data.lineKey,
      label: parsed.data.label,
    });
  }

  /** Release a line. Authorized to the holder. */
  @Delete('lines/:claimId')
  @HttpCode(200)
  async releaseLine(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('claimId') claimId: string,
    @Body() body: unknown,
    @Req() req: SessionRequest,
  ) {
    // The body carries only an idempotency key. Validated rather than ignored,
    // for the reason `contribute` validates its own: a caller whose key was
    // silently dropped believes it has retry protection it does not have.
    const parsed = ReleaseLineSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        'idempotencyKey must be a bare identifier of 8-128 characters: no whitespace, no shell metacharacters',
      );
    }
    const actor = await this.actors.resolve(slug, incidentId, req.user!.sub);
    return this.lineClaims.release(slug, incidentId, actor, claimId);
  }

  /**
   * Rule a line OUT (Landfall Edge T083; FR-019/FR-023) — the event this
   * codebase did not have. `libs/context-frame/src/brief.ts` recorded that
   * nothing here meant "this claim was actively disproven", so
   * `FrameBrief.disproved` was always `[]`, FR-019's `own-line-ruled-out`
   * interrupt could never fire, and FR-023's exclusionary-first ordering had
   * nothing exclusionary to prefer.
   *
   * ⚠️ NOT `DELETE`, AND NOT ON THE RELEASE ROUTE. Ruling a line out and handing
   * it back are different facts about different things (the investigation vs.
   * its ownership); folding them into one call would make the post-incident
   * record unable to tell "we proved it was not this" from "somebody stopped
   * working on it", which is most of what a postmortem is for.
   */
  @Post('lines/:claimId/ruled-out')
  @HttpCode(201)
  async ruleOutLine(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('claimId') claimId: string,
    @Body() body: unknown,
    @Req() req: SessionRequest,
  ) {
    const parsed = RuleOutLineSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        'statement must be a single line of text saying what was ruled out, and idempotencyKey must be a bare identifier of 8-128 characters',
      );
    }
    const actor = await this.actors.resolve(slug, incidentId, req.user!.sub);
    return this.lineClaims.ruleOut(slug, incidentId, actor, claimId, {
      statement: parsed.data.statement,
    });
  }

  /** Every line claim on this incident — who owns what, and what has been
   * handed back. Read by the panel and by the post-incident record. */
  @Get('lines')
  lines(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.lineClaims.list(slug, incidentId);
  }

  // ---- proposals / signals / votes (Landfall Edge US4, T106) --------------
  //
  // ⚠️ THE SAME GUARD STACK AS EVERY OTHER ROUTE HERE, AND `humanActorId` IS
  // ALWAYS `req.user.sub` (`contracts/control-plane.md` §6). Every body schema
  // below is `.strict()` and has NOWHERE to name an actor, so a request that
  // tries is a 400 rather than a request whose identity claim is quietly
  // ignored — which is the shape of #249, the shipped bug
  // `ParticipantActorService` exists to have fixed once.
  //
  // ⚠️ WHY A SIGNAL AND A VOTE ARE TWO ROUTES AND NOT ONE WITH A `kind`. FR-024
  // requires them to be separate record types and FR-050 requires them
  // structurally separable in the post-incident record. A discriminator field is
  // a field, and a field can be set; two routes with two schemas and two event
  // types cannot be collapsed by a caller.

  /** Open a proposal. An AGENT may open one — proposing is not deciding, and an
   * agent that could not propose would assert conclusions in prose instead,
   * which is the failure this model replaces. */
  @Post('proposals')
  @HttpCode(201)
  async openProposal(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: unknown,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    const parsed = OpenProposalSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'a proposal needs a single-line statement, a subject naming the implicated resource as a lowercase bare identifier, and an idempotencyKey',
      );
    }
    const actor = await this.actors.resolve(slug, incidentId, req.user!.sub, agentInstanceId);
    return this.proposals.open(slug, incidentId, actor, {
      statement: parsed.data.statement,
      subject: parsed.data.subject,
    });
  }

  /** Record an agent's EVIDENCE for or against. Never a vote: FR-025's
   * exclusion is structural — this writes `proposal.signal`, and the tally is
   * folded from `proposal.voted` only. */
  @Post('proposals/:proposalId/signal')
  @HttpCode(201)
  async signalProposal(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    const parsed = AgentSignalSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'a signal needs a position, a confidence between 0 and 1, the artifacts it examined as bare identifiers, and an idempotencyKey',
      );
    }
    const actor = await this.actors.resolve(slug, incidentId, req.user!.sub, agentInstanceId);
    return this.proposals.signal(slug, incidentId, actor, proposalId, {
      position: parsed.data.position,
      confidence: parsed.data.confidence,
      examinedArtifacts: parsed.data.examinedArtifacts,
      ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
    });
  }

  /** Cast a human vote — the ONLY thing that changes incident state (FR-026),
   * enforced by `ParticipantActorService.assertHumanDecision` inside the
   * service, which is the one place a `kind` is trustworthy. */
  @Post('proposals/:proposalId/vote')
  @HttpCode(201)
  async voteProposal(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    const parsed = HumanVoteSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        'a vote needs a position of "support" or "oppose", an optional single-line reason, and an idempotencyKey',
      );
    }
    const actor = await this.actors.resolve(slug, incidentId, req.user!.sub, agentInstanceId);
    // ⚠️ `castVia` IS STAMPED BY THE SERVER, NEVER READ FROM THE BODY —
    // `edge-decisions.ts`'s property 4, and `HumanVoteSchema` is `.strict()`
    // with nowhere to put one precisely so a client cannot assert it.
    //
    // ⚠️ AND IT IS `'web'` EVEN WHEN THE EDGE PANEL SENT IT, WHICH IS THE HONEST
    // VALUE RATHER THAN THE FLATTERING ONE. The Edge daemon publishes its
    // spooled votes through THIS route, and the server has no server-known way
    // to tell it from a browser: `req.user.edge` marks an incident-scoped
    // session, but a human GUEST joining through a share link carries one too
    // (feature 024/037), so branching on it would relabel a guest's browser vote
    // as a panel vote. A request header would be exactly the client-asserted
    // channel property 4 forbids. `'panel'` therefore stays unstamped until the
    // server has a real signal, and **nothing depends on it**: FR-053's
    // one-live-vote-per-human rule collapses on `voterKey(actor)`, not on this
    // field, which is provenance for the record.
    // `'chat-bridge'` is stamped by US8's own entry point, which the server owns.
    return this.proposals.vote(
      slug,
      incidentId,
      actor,
      proposalId,
      { position: parsed.data.position, ...(parsed.data.reason ? { reason: parsed.data.reason } : {}) },
      'web',
    );
  }

  /** Withdraw — the only exit from an open proposal other than a majority
   * (FR-030, T114). Authorized to the AUTHOR, matched server-side against the
   * `proposal.opened` actor. */
  @Delete('proposals/:proposalId')
  @HttpCode(200)
  async withdrawProposal(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    const parsed = WithdrawProposalSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException(
        'idempotencyKey must be a bare identifier of 8-128 characters: no whitespace, no shell metacharacters',
      );
    }
    const actor = await this.actors.resolve(slug, incidentId, req.user!.sub, agentInstanceId);
    return this.proposals.withdraw(slug, incidentId, actor, proposalId);
  }

  /** Every proposal on this incident, each with its LIVE tally and current
   * denominator, so the panel can render an unresolved one as open with its
   * standing rather than as stalled (T114). */
  @Get('proposals')
  proposalList(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.proposals.list(slug, incidentId);
  }

  /**
   * Real search hits (feature 116, US1, FR-005) — replaces `search_context`'s
   * current count-only response. `q` is required and non-empty.
   */
  @Get('context/search')
  contextSearch(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('q') q: string | undefined,
    @Query('agentInstanceId') agentInstanceId: string | undefined,
    @Req() req: SessionRequest,
  ) {
    if (!q || !q.trim()) throw new BadRequestException('a non-empty search query `q` is required');
    return this.roomState.search(slug, incidentId, req.user!.sub, agentInstanceId, q).then((hits) => ({ hits }));
  }
}
