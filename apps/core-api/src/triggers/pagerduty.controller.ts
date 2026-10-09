// pagerduty.controller.ts — `POST /triggers/pagerduty/:slug` (story #206).
//
// The one public surface this feature adds. It has no bearer token by design:
// PagerDuty webhook subscriptions cannot set an arbitrary Authorization header,
// and a token embedded in the URL would be written in plaintext into Caddy's
// access logs and into PagerDuty's own subscription record. Authentication is
// therefore cryptographic — see `PagerDutySignatureGuard`.
//
// THE `:slug` IN THE PATH IS NOT A CREDENTIAL. It selects which tenant's secret
// the signature is verified against, nothing more; an unknown slug and a valid
// slug with a bad signature return the identical 401, so the route cannot be used
// to enumerate organizations.
//
// WHICH STATUS CODES MATTER TO PAGERDUTY: any non-2xx is retried with backoff and
// eventually disables the subscription. So the only non-2xx responses here are
// the ones where retrying is genuinely the right behaviour (401 — fix the secret;
// 400 — the body was not a webhook at all) or where the caller must fix its
// payload (422). A replay, an unsupported event type and a follow-up with no room
// to attach to are all 200s.

import {
  Controller,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { ServerResponse } from 'node:http';
import {
  PagerDutySignatureGuard,
  type PagerDutyIngestRequest,
} from './pagerduty-signature.guard';
import { PagerDutyWebhookService } from './pagerduty.service';

@Controller()
export class PagerDutyWebhookController {
  constructor(private readonly service: PagerDutyWebhookService) {}

  /**
   * Rate-limited at 120/min per the global throttler's keying. Generous next to
   * real traffic (a busy organization pages a few dozen times a day) but low
   * enough to bound the pre-authentication work a flood can buy — each rejected
   * request still costs a tenant lookup once the cheap checks pass. Caddy's
   * per-IP limit and the global throttler sit in front of this one.
   */
  @Post('triggers/pagerduty/:slug')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @UseGuards(PagerDutySignatureGuard)
  @HttpCode(200)
  async ingest(
    @Req() request: PagerDutyIngestRequest,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<Record<string, unknown>> {
    const event = request.pdEvent;
    const org = request.pdOrg;
    if (!event || !org) {
      // Unreachable: the guard attaches both or throws. Defensive, and it fails
      // CLOSED rather than treating an unverified body as trusted.
      throw new UnauthorizedException({ error: 'unauthorized' });
    }

    if ('unsupported' in event) {
      // A well-formed v3 envelope carrying an event type this feature does not
      // handle (`incident.acknowledged`, `incident.annotated`, …). 200, not 422:
      // PagerDuty did nothing wrong, and a non-2xx would make it retry forever.
      return { status: 'ignored', reason: 'unsupported_event_type' };
    }

    const outcome = await this.service.ingest(org, event);
    response.statusCode = outcome.httpStatus;

    switch (outcome.status) {
      case 'created':
        return {
          status: 'created',
          incidentId: outcome.incidentId,
          workspaceUrl: outcome.workspaceUrl,
        };
      case 'linked':
      case 'appended':
      case 'self-authored-echo':
        return {
          status: outcome.status,
          incidentId: outcome.incidentId,
          workspaceUrl: this.service.workspaceUrl(org.slug, outcome.incidentId),
        };
      default:
        return { status: outcome.status };
    }
  }
}
