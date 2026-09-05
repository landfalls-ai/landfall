// buzz-webhook.controller.ts — `POST /triggers/buzz/:slug` (feature
// 20260905-104436-buzz-acp-integration, US4, FR-019/FR-021;
// contracts/buzz-trigger-webhook.md).
//
// Publicly reachable: the address a team's own Buzz workflow `call_webhook`
// step posts to when a message or a reaction should open a war room. Not gated
// by network location; gated entirely by `BuzzWebhookGuard`'s per-organization
// shared secret. By the time any code here runs the tenant is already resolved
// from that secret and attached to the request.
//
// THE TENANT COMES FROM THE GUARD, NEVER FROM THE BODY OR THE URL — same posture
// as every other webhook controller in this directory: the payload is fully
// attacker-controlled once someone holds a valid secret for their OWN
// organization, and the `:slug` in the URL is only ever COMPARED to the
// secret's organization, never used to pick one.
//
// WHAT THIS CONTROLLER DELIBERATELY DOES NOT DO: post the war-room link back
// into the Buzz thread. The Slack interactivity controller records the same
// refusal and the reason is the same — every outbound message goes through the
// comms gate, never through a trigger controller. FR-021's reply-back is the
// Story 3 reactor's job: it sees this incident's `incident.triggered` with
// `source: 'buzz'` and posts the root message as a reply in the originating
// thread (research.md R6).
//
// WHY EVERY AUTHENTICATED ANSWER IS A 2xx. Buzz's workflow runner retries a
// failed `call_webhook`; a body this route cannot use (no `message_id`, no
// `channel_id`) is `200 {outcome:"ignored"}` — accepted, recorded as nothing,
// never retried. The ONLY non-2xx an authenticated caller can provoke is a 503
// for a genuine Landfall-side failure, where "please send it again" is honest.
//
// THE RESPONSE TABLE (contracts/buzz-trigger-webhook.md):
//
//   401 {error:"unauthorized"}                 → `BuzzWebhookGuard`, uniform.
//   200 {outcome:"opened", incidentId, ...}     → no open incident carries this
//                                                 message id.
//   200 {outcome:"attached", incidentId, ...}   → an open incident already does
//                                                 (a repeat delivery of the same
//                                                 message; `trigger.repeated` is
//                                                 appended to that room).
//   200 {outcome:"ignored"}                     → a body with no usable
//                                                 `channel_id` / `message_id`.
//   503 {error:"unavailable"}                   → a Landfall-side failure while
//                                                 opening or attaching.

import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { TriggerResult } from '@landfall/contracts';
import {
  BuzzWebhookGuard,
  type BuzzWebhookRequest,
} from './buzz-webhook.guard';
import { normalizeBuzz, readBuzzWebhookBody } from './normalize';
import { TriggersService } from './triggers.service';

/** The body of every authenticated response. `incidentId`/`workspaceUrl` are
 * present only for the outcomes that name a room — safe to return, since the
 * caller already proved it holds this organization's own secret. */
export interface BuzzIngestResponse {
  outcome: TriggerResult['outcome'];
  incidentId?: string;
  workspaceUrl?: string;
}

/** The single shared no-op answer. One object shape, one place. */
const IGNORED: BuzzIngestResponse = { outcome: 'ignored' };

@Controller()
export class BuzzWebhookController {
  private readonly logger = new Logger(BuzzWebhookController.name);

  constructor(private readonly triggers: TriggersService) {}

  /**
   * `POST /triggers/buzz/:slug` — contracts/buzz-trigger-webhook.md.
   *
   * Rate-limited at 60/min, the same budget the Opsgenie and Alertmanager
   * webhooks carry: a workflow reacting to a busy channel can fire in bursts.
   */
  @Post('triggers/buzz/:slug')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseGuards(BuzzWebhookGuard)
  @HttpCode(200)
  async ingest(
    @Req() request: BuzzWebhookRequest,
    @Body() body: unknown,
  ): Promise<BuzzIngestResponse> {
    const org = request.buzzOrg;
    if (!org) {
      // Unreachable: the guard attaches the resolved organization or throws.
      // Defensive, and it fails CLOSED.
      throw new UnauthorizedException({ error: 'unauthorized' });
    }

    // `readBuzzWebhookBody` accepts JSON and form-encoded bodies (the workflow
    // runner's serialization is unverified until the captured delivery lands)
    // and is total: it never throws, it only reports what it could read.
    const parsed = readBuzzWebhookBody(body);
    if (!parsed.channelId || !parsed.messageId) {
      // The two ids this whole route keys on. Without them there is nothing to
      // dedup against and nothing for the reactor to reply to, so accept and
      // drop, exactly as the Alertmanager route does for a missing groupKey.
      this.logger.warn(
        `Buzz delivery ignored — missing channel_id/message_id; org=${org.slug}`,
      );
      return IGNORED;
    }

    const normalized = normalizeBuzz(parsed);

    try {
      const result = await this.triggers.ingestBuzz(normalized, org);
      if (result.outcome === 'ignored') {
        return IGNORED;
      }
      return {
        outcome: result.outcome,
        incidentId: result.incidentId,
        workspaceUrl: result.workspaceUrl,
      };
    } catch (error) {
      this.logger.error(
        `Buzz ingest failed — org=${org.slug} message=${parsed.messageId.slice(0, 16)}…: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }
}
