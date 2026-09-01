// chat-bridge.controller.ts — the chat bridge's configuration surface
// (Landfall Edge US8, T195/T196/T200).
//
// Four routes, and the split between them is the Principle V boundary:
//
//   GET     — member-readable. "Will entries post by themselves, or wait for
//             someone?" is a fact about the room everyone in it should be able
//             to see, not an admin secret.
//   POST    — admin. Binding a channel decides that individual incident entries
//             leave the room for a customer workspace.
//   POST    /approval — admin. THE standing approval: the one human decision
//             that lets a bridged entry skip the per-message click.
//   DELETE  /approval — admin, idempotent. Revoking leaves the BINDING in
//             place; entries go back to being drafted, which is the safe state
//             rather than an outage.
//
// Shaped on `escalation-approval.controller.ts` — same class-level admin gate
// with a member-readable GET, same "no version in the body" rule (the approved
// version is computed server-side from the stored configuration, so a stale
// body cannot approve something else), and the same automatic audit from the
// global interceptor on the state-changing methods.
//
// ⚠️ AND THE ADMIN GATE IS RE-CHECKED HERE RATHER THAN TRUSTED FROM THE GUARD,
// because on THIS controller it was not enforcing what it appears to. Unlike
// `escalation-approval.controller.ts`, whose path is org-level, these routes are
// `:incidentId`-scoped — and `PoliciesGuard` short-circuits an incident-scoped
// edge/guest session to `true` for a route bound to its own incident. It used to
// do that for ANY relation, so a redeemed share ticket — exactly what the "share
// with an agent" flow mints, and what then lives inside a coding agent's
// configuration on somebody's laptop — cleared this `admin` gate with no
// organization membership at all: bind an outbound Slack bridge, then grant its
// own standing approval, and `ChannelMirrorService.bridgeEntry` starts posting
// room entries into a real customer workspace with no human having approved
// anything (Principle V, defeated end to end).
//
// The guard's short-circuit is now allow-listed to `member`, which closes that
// on its own. The explicit refusal below is the second lock, and it is stricter
// than the first on purpose: it also refuses an edge session belonging to a
// genuine admin, whose OpenFGA `admin` tuple the guard would otherwise honor.
// Binding a customer workspace and granting a standing approval are console
// decisions by a person; an incident-scoped credential minted for an agent is
// not the right instrument for either, whatever its holder could do elsewhere.
// The member-readable GET is deliberately left reachable — "will entries post by
// themselves?" is a fact about the room its participants should be able to see.

import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { OnCallService } from './oncall.service';

/** The one refusal every configuring verb below throws for an edge/guest
 * session. Same `out-of-scope` shape the edge surface already uses
 * (`signals.controller.ts`, `guardrail-decisions.controller.ts`), and safe for
 * the same reason: the caller is already authenticated to this incident, so a
 * real 403 is not a new enumeration oracle. */
function refuseEdgeSession(req: SessionRequest): void {
  if (req.user?.edge) throw new ForbiddenException('out-of-scope');
}

/** The bind request. `channelRef` is optional — it defaults to the channel
 * `oncall.channel.bound` already names for this incident. */
interface BindBody {
  workspaceRef?: string;
  channelRef?: string;
  inboundVotesEnabled?: boolean;
}

@Controller('o/:slug/incidents/:incidentId/oncall/chat-bridge')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class ChatBridgeController {
  constructor(private readonly oncall: OnCallService) {}

  /** The binding and whether its standing approval is currently valid. */
  @Get()
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  status(@Param('slug') slug: string, @Param('incidentId') incidentId: string) {
    return this.oncall.chatBridgeStatus(slug, incidentId);
  }

  /**
   * Bind (or re-point) this incident's chat bridge.
   *
   * ⚠️ ANY CHANGE HERE CLEARS THE STANDING APPROVAL, structurally — the
   * approved version is a content hash of exactly these fields. An admin who
   * re-points the channel or turns on inbound votes must grant again, and there
   * is no flag anywhere for a write path to forget to reset.
   */
  @Post()
  @HttpCode(201)
  bind(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: BindBody,
    @Req() req: SessionRequest,
  ) {
    refuseEdgeSession(req);
    return this.oncall.bindChatBridge(slug, incidentId, {
      workspaceRef: body?.workspaceRef ?? '',
      channelRef: body?.channelRef,
      inboundVotesEnabled: body?.inboundVotesEnabled ?? false,
    });
  }

  /** Grant the standing approval for the binding AS IT IS NOW. No body: the
   * version is read server-side, so a stale request cannot approve a
   * configuration the admin never saw. */
  @Post('approval')
  @HttpCode(201)
  grant(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    refuseEdgeSession(req);
    return this.oncall.grantChatBridgeApproval(slug, incidentId, req.user!.sub);
  }

  /** Revoke it. Idempotent — revoking twice is a no-op, not an error.
   *
   * Refused for an edge session like the other two verbs. Revoking is the SAFE
   * direction, so this is not the dangerous half — but a credential that cannot
   * grant an approval should not be able to churn one either, and an approval
   * dropped mid-incident is a real disruption (entries stop posting and start
   * waiting for a human) rather than a harmless no-op. */
  @Delete('approval')
  @HttpCode(200)
  revoke(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Req() req: SessionRequest) {
    refuseEdgeSession(req);
    return this.oncall.revokeChatBridgeApproval(slug, incidentId);
  }
}
