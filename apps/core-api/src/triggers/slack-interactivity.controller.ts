// slack-interactivity.controller.ts — the INBOUND half of the chat bridge:
// a vote cast from Slack (Landfall Edge US8, T197; spec.md FR-053, US8 AS2).
//
// This is the fifth public webhook route in this directory and it follows the
// same four established pieces — a route-scoped body cap (`slack-body-limit.ts`),
// a fail-closed signature guard (`slack-signature.guard.ts`), a derived
// external-ref → incident index (`chat-bridge-binding.service.ts`), and a
// controller that writes through an EXISTING service rather than a new one. It
// is not a new subsystem, and the one thing here that had no precedent at all
// is the reverse identity resolution, which lives in its own file for exactly
// that reason.
//
// ── EVERY AUTHENTICATED ANSWER IS 200, AND THAT IS SLACK'S CONTRACT ────────
//
// Slack shows the clicking user a red "operation failed" banner on any non-2xx
// and retries nothing. So a vote that cannot be recorded — an unknown channel,
// an unresolvable human, a closed proposal — answers 200 with an outcome the
// SERVER records, never a 4xx. The only non-2xx this controller can produce is
// the guard's uniform 401 and its 400 for an unparseable body.
//
// ⚠️ AND THAT MAKES SILENCE THE DEFAULT FAILURE, WHICH IS THE ONE THING FR-012
// FORBIDS. A refusal that only lived in an HTTP status nobody sees would be the
// quiet failure this whole spec exists to remove. So every outcome — accepted,
// refused, and why — is appended to the INCIDENT'S OWN TIMELINE as
// `chat.bridge.vote`, where the room can see that somebody in Slack tried to
// vote and what became of it.
//
// ⚠️ WHAT THIS DELIBERATELY DOES NOT DO: post back to Slack's `response_url`.
// That would be a SECOND path to a customer workspace, outside the feature-009
// approval gate and outside the standing-approval mechanism the outbound half
// rides (T196). `research.md` R10 rejects a parallel un-gated bridge outright,
// and "it is only an ephemeral reply to the person who clicked" is exactly the
// reasoning by which a second path gets built. RECORDED CONSEQUENCE, not an
// oversight: a Slack voter whose identity cannot be resolved sees nothing
// happen in Slack. They are visible in the room, and the next bridged entry
// carries the current tally — but the click itself is silent to them. Closing
// that needs the reply to go through the same gate as every other outbound
// message, which is a design decision this task is not authorized to take
// alone.

import {
  Controller,
  HttpCode,
  Injectable,
  Logger,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SLACK_VOTE_ACTION_PREFIX } from '@landfall/triggers';
import { IncidentsService } from '../incidents/incidents.service';
import { ProposalsService } from '../edge/proposals.service';
import {
  ChatBridgeBindingService,
  chatBridgeExternalId,
} from './chat-bridge-binding.service';
import { SlackIdentityService } from './slack-identity.service';
import { SlackSignatureGuard, type SlackInteractivityRequest } from './slack-signature.guard';
import { errorMessage } from '../common/error-message';

/** The system actor on the record of an inbound attempt. A refused vote is not
 * somebody's action on the timeline; it is the bridge reporting what it saw. */
const BRIDGE_ACTOR = 'chat-bridge';

/** The event type recording ONE inbound vote attempt and its outcome. */
export const BRIDGE_VOTE_TYPE = 'chat.bridge.vote';

/**
 * What became of one interactivity delivery.
 *
 * `outcome` is deliberately coarse on the wire and precise on the timeline: the
 * response body is read by Slack (which does nothing with it) and by this
 * feature's tests, while the reason a vote was refused belongs in the room and
 * in the audit log, not in a reply an unauthenticated caller could enumerate
 * against.
 */
export interface SlackInteractivityResponse {
  outcome: 'recorded' | 'ignored';
}

@Injectable()
@Controller()
export class SlackInteractivityController {
  private readonly logger = new Logger(SlackInteractivityController.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly bindings: ChatBridgeBindingService,
    private readonly identities: SlackIdentityService,
    private readonly proposals: ProposalsService,
  ) {}

  /**
   * `POST /triggers/slack/:slug` — one Block Kit interaction.
   *
   * ⚠️ THE SLUG SELECTS A SECRET; IT AUTHENTICATES NOTHING. By the time this
   * method runs, `SlackSignatureGuard` has verified the delivery against a
   * secret only this tenant holds and attached the resolved org — so nothing
   * here reads a tenant from the payload, and nothing re-resolves one.
   *
   * The 60/minute route throttle matches the other public webhook routes. A
   * human clicking buttons in a channel is nowhere near it; a script is.
   */
  @Post('triggers/slack/:slug')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseGuards(SlackSignatureGuard)
  @HttpCode(200)
  async interact(@Req() request: SlackInteractivityRequest): Promise<SlackInteractivityResponse> {
    const org = request.slackOrg;
    const payload = request.slackPayload;
    if (!org || !payload) {
      // Defensive: covers a mis-wired route (the guard removed, a controller
      // registered without it), never a rejected credential — the guard throws
      // its own uniform 401 long before this.
      throw new ForbiddenException({ error: 'unauthorized' });
    }

    // Not a vote at all — a Slack `view_submission`, a shortcut, a button from
    // some other Landfall-hosted message. Accepted and ignored: refusing it
    // would show the clicking user a failure for something that was never this
    // route's business.
    if (payload.type !== 'block_actions' || !payload.action) {
      return { outcome: 'ignored' };
    }
    if (!payload.channelId || !payload.userId) return { outcome: 'ignored' };

    const externalId = chatBridgeExternalId('slack', payload.teamId, payload.channelId);
    const binding = await this.bindings.findByExternalId(org.id, externalId);
    // An unknown channel and ANOTHER TENANT'S channel are the same miss, by
    // construction of the unique key — see the binding service's own comment.
    if (!binding) return { outcome: 'ignored' };
    if (!binding.inboundVotesEnabled) {
      await this.record(org.slug, binding.incidentId, {
        outcome: 'refused',
        reason: 'inbound-votes-disabled',
        channelRef: binding.channelRef,
        proposalId: payload.action.proposalId,
        position: payload.action.position,
      });
      return { outcome: 'ignored' };
    }

    // ⚠️ THE WHOLE OF FR-053 IS THIS CALL. `voterKey` collapses a panel vote
    // and a chat vote into one voter IF AND ONLY IF both carry the same
    // `humanActorId`; there is no de-duplication step of this feature's own,
    // and there must not be one. See `slack-identity.service.ts`'s header for
    // what a synthetic id would do here.
    const identity = await this.identities.resolve(org.slug, org.id, payload.userId);
    if (!identity.resolved) {
      await this.record(org.slug, binding.incidentId, {
        outcome: 'refused',
        reason: `identity-${identity.reason}`,
        channelRef: binding.channelRef,
        proposalId: payload.action.proposalId,
        position: payload.action.position,
        slackUserId: payload.userId,
      });
      return { outcome: 'ignored' };
    }

    try {
      const result = await this.proposals.vote(
        org.slug,
        binding.incidentId,
        // `kind: 'member'` is established, not asserted: `identity.resolved`
        // required a real `Membership` row in THIS tenant. An agent cannot
        // reach this path at all — there is no Slack account behind an agent
        // instance — and `ProposalsService.vote` re-checks anyway through
        // `assertHumanDecision`, which is the one place `kind` is trustworthy.
        { humanActorId: identity.humanActorId, agentInstanceId: '', displayName: identity.displayName, kind: 'member' },
        payload.action.proposalId,
        { position: payload.action.position },
        // ⚠️ STAMPED BY THE SERVER, NEVER READ FROM THE PAYLOAD. `castVia` is
        // provenance the record SHOWS and the tally never counts by — see
        // `edge.controller.ts`'s own note on the same field.
        'chat-bridge',
      );
      await this.record(org.slug, binding.incidentId, {
        outcome: 'recorded',
        channelRef: binding.channelRef,
        proposalId: payload.action.proposalId,
        position: payload.action.position,
        displayName: identity.displayName,
        proposalState: result.proposalState,
        ...(result.replacedPosition ? { replacedPosition: result.replacedPosition } : {}),
      });
      return { outcome: 'recorded' };
    } catch (error) {
      // A vote on a proposal that does not exist, or on one this room has since
      // withdrawn, is a fact about timing rather than an error to retry —
      // recorded and answered 200 for the reason at the top of this file.
      const expected = error instanceof NotFoundException || error instanceof ConflictException || error instanceof ForbiddenException;
      if (!expected) throw error;
      await this.record(org.slug, binding.incidentId, {
        outcome: 'refused',
        reason: 'proposal-unavailable',
        channelRef: binding.channelRef,
        proposalId: payload.action.proposalId,
        position: payload.action.position,
        displayName: identity.displayName,
      });
      return { outcome: 'ignored' };
    }
  }

  /**
   * Append the record of ONE inbound attempt to the incident's timeline.
   *
   * Best-effort by construction: a failure to record must never turn a vote
   * that DID land into a 500 that makes the clicking user think it did not.
   * Logged rather than thrown, and the vote itself is already durable by the
   * time this runs.
   */
  private async record(slug: string, incidentId: string, payload: Record<string, unknown>): Promise<void> {
    try {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const tl = await this.incidents.getTimeline(slug, incidentId);
        const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
        try {
          await this.incidents.appendSystemEvent(
            slug,
            incidentId,
            { type: BRIDGE_VOTE_TYPE, expectedSeq, payload: { ...payload, at: new Date().toISOString() } },
            BRIDGE_ACTOR,
          );
          return;
        } catch (error) {
          if (error instanceof ConflictException) continue;
          throw error;
        }
      }
    } catch (error) {
      this.logger.warn(
        `could not record a chat-bridge vote outcome on ${incidentId}: ${
          errorMessage(error)
        }`,
      );
    }
  }
}

/** Re-exported so the outbound half and this route name the same prefix. A
 * second literal is how a button that nothing recognizes gets shipped. */
export { SLACK_VOTE_ACTION_PREFIX };
