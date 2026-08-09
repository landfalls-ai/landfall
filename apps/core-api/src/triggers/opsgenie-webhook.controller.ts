// opsgenie-webhook.controller.ts — `POST /triggers/opsgenie` (task #389,
// story #207, tasks.md T013).
//
// The single public surface this feature adds. Like `POST /triggers/aws-sns`
// (feature 040) and `POST /triggers/pagerduty/:slug` (story #206) it carries no
// session and no bearer token: an Opsgenie action webhook cannot be made to
// present an Authorization header, so authentication is proof that the caller
// holds THIS organization's own webhook secret and nothing else. That proof is
// `OpsgenieWebhookGuard`'s job; by the time any code here runs, the tenant is
// already resolved and attached to the request.
//
// THE TENANT COMES FROM THE GUARD, NEVER FROM THE BODY. The payload is fully
// attacker-controlled once someone holds a valid secret for their OWN
// organization, so a tenant id read out of it would be a cross-tenant write
// primitive. Nothing here looks for one.
//
// WHY EVERY AUTHENTICATED ANSWER IS A 2xx. Opsgenie retries a non-2xx delivery
// with backoff and eventually disables the webhook integration outright. So an
// action this story does not handle, a body that is not shaped like an Opsgenie
// alert at all, and a payload missing the one field the whole feature keys on
// (`alert.alertId`) are all `202 {outcome:"ignored"}` — accepted, recorded as
// nothing, never retried. The ONLY non-2xx this controller can produce is the
// guard's uniform 401 and, per contracts/opsgenie-webhook.md, a 503 for a
// genuine Landfall-side failure, which is the one case where "please send it
// again" is the honest answer.
//
// ─── SCOPE ──────────────────────────────────────────────────────────────────
// `Create` routes to {@link OpsgenieWebhookController.openOrAttach}, which
// opens or attaches a war room against `OpsgenieLinkService` +
// `TriggersService.ingestOpsgenie` (T014/#390). Acknowledge/Close are `ignored`
// here and become `recorded` in US2 (T017-T022).
//
// This controller, its guard and `OpsgenieLinkService` are registered on
// `TriggersModule` (T015/#391), which is what makes the route reachable at all.
// T014 and T015 landed together on purpose: registering the route while
// open-or-attach was still the 503 stub would have put a permanently-failing
// endpoint in front of a customer's Opsgenie integration.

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
import {
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  OPENAPI_OPSGENIE_SECRET_SCHEME,
  OPENAPI_TAG_TRIGGERS,
} from '../openapi';
import {
  OpsgenieWebhookGuard,
  type OpsgenieOrg,
  type OpsgenieWebhookRequest,
} from './opsgenie-webhook.guard';
import { normalizeOpsgenie } from './normalize';
import type { NormalizedOpsgenieAction } from './triggers.types';
import { OpsgenieLinkService } from './opsgenie-link.service';
import { TriggersService } from './triggers.service';

/** The Opsgenie action values this story dispatches on. Everything else no-ops. */
export const OPSGENIE_CREATE_ACTION = 'Create';

/**
 * The body of every authenticated response, per
 * `specs/052-opsgenie-webhook-ingest/contracts/opsgenie-webhook.md`.
 *
 * `incidentId` is present only for the outcomes that name a room. It is safe to
 * return: the caller has already proved it holds this organization's own webhook
 * secret, so it learns nothing it could not ask Opsgenie for.
 */
export interface OpsgenieIngestResponse {
  outcome: 'opened' | 'attached' | 'recorded' | 'ignored';
  incidentId?: string;
}

/** The single shared no-op answer. Deliberately one object shape, one place. */
const IGNORED: OpsgenieIngestResponse = { outcome: 'ignored' };

@ApiTags(OPENAPI_TAG_TRIGGERS)
@Controller()
export class OpsgenieWebhookController {
  private readonly logger = new Logger(OpsgenieWebhookController.name);

  constructor(
    private readonly links: OpsgenieLinkService,
    private readonly triggers: TriggersService,
  ) {}

  /**
   * `POST /triggers/opsgenie` — contracts/opsgenie-webhook.md.
   *
   * Rate-limited at 60/min (research.md Decision 7): double `selfmon`'s 30/min,
   * because one Opsgenie account can plausibly fire Create + Acknowledge + Close
   * across several concurrently-open alerts, unlike SNS's much sparser alarm
   * cadence. Caddy's per-IP limit and the global throttler sit in front of this
   * one, so this budget exists to make THIS endpoint's own ceiling explicit and
   * assertable (SC-004) rather than to be the only thing standing there.
   *
   * 202 for every authenticated outcome — see the header note on why a 4xx here
   * would be a self-inflicted retry storm.
   */
  @Post('triggers/opsgenie')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseGuards(OpsgenieWebhookGuard)
  @HttpCode(202)
  @ApiSecurity(OPENAPI_OPSGENIE_SECRET_SCHEME)
  @ApiOperation({
    summary: 'Ingest an Opsgenie alert action webhook',
    description:
      'Opens or attaches a Landfall war room for an Opsgenie alert. The tenant ' +
      'is resolved from the presented secret and NEVER from the request body, ' +
      'which is fully attacker-controlled once anyone holds a valid secret for ' +
      'their own organization.\n\n' +
      'Every authenticated outcome is a 202, including ones this endpoint does ' +
      'nothing with. That is deliberate: Opsgenie retries a non-2xx delivery ' +
      'with backoff and eventually disables the webhook integration outright, ' +
      'so answering 4xx to an odd-but-authenticated payload would be asking for ' +
      'the same payload again, forever.',
  })
  @ApiBody({
    description:
      "An Opsgenie action webhook payload. The shape is Opsgenie's, not " +
      "Landfall's; only the fields below are relied on, and unknown fields are " +
      'ignored rather than rejected.',
    required: true,
    schema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          example: 'Create',
          description:
            'Create | Acknowledge | Close, or any other Opsgenie action ' +
            '(accepted and ignored).',
        },
        alert: {
          type: 'object',
          properties: {
            alertId: {
              type: 'string',
              example: 'abc-123',
              description:
                'The stable Opsgenie-side id this endpoint keys on. Without ' +
                'it there is nothing to link an incident to, and the delivery ' +
                'is ignored.',
            },
            message: {
              type: 'string',
              example: 'High latency on checkout-service',
            },
            priority: { type: 'string', example: 'P1' },
            tags: {
              type: 'array',
              items: { type: 'string' },
              example: ['service:checkout-service'],
            },
            source: { type: 'string', example: 'Datadog' },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 202,
    description:
      'Accepted. `outcome` is `opened` (a new war room), `attached` (an ' +
      'existing open room for this alert — nothing is written), `recorded` (an ' +
      'Acknowledge/Close appended to a linked room), or `ignored` (nothing to ' +
      'act on: an unrecognized action, an alert with no link, or a body that ' +
      'parsed but is not shaped like an Opsgenie alert). `incidentId` is ' +
      'present only for the outcomes that name a room, and is safe to return ' +
      'because the caller already proved it holds this organization’s secret.',
    schema: {
      type: 'object',
      required: ['outcome'],
      properties: {
        outcome: {
          type: 'string',
          enum: ['opened', 'attached', 'recorded', 'ignored'],
        },
        incidentId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      'The request body is not parseable JSON. This is the Express body ' +
      'parser, which runs BEFORE the guard — so no secret was read and nothing ' +
      'about the request was authenticated. Documented because the boundary is ' +
      'deliberate (issue #402): it matches the sibling PagerDuty route, which ' +
      'also refuses an over-large body pre-authentication.',
  })
  @ApiResponse({
    status: 401,
    description:
      'Missing, malformed, or unmatched secret. The body is byte-identical for ' +
      'every rejection cause (FR-003) — a differing response would be an ' +
      'oracle for which organizations exist or have configured Opsgenie.',
    schema: {
      type: 'object',
      properties: { error: { type: 'string', example: 'unauthorized' } },
    },
  })
  @ApiResponse({
    status: 429,
    description:
      'Rate limited. This endpoint allows 60 deliveries per minute, on top of ' +
      'the global throttle and Caddy’s own per-IP limit.',
  })
  @ApiResponse({
    status: 503,
    description:
      'A Landfall-side failure while opening a room. The one case where "send ' +
      'it again" is the honest answer, so it is deliberately NOT laundered ' +
      'into a 202 that would tell Opsgenie the alert was handled when no room ' +
      'exists.',
    schema: {
      type: 'object',
      properties: { error: { type: 'string', example: 'unavailable' } },
    },
  })
  async ingest(
    @Req() request: OpsgenieWebhookRequest,
    @Body() body: unknown,
  ): Promise<OpsgenieIngestResponse> {
    const org = request.opsgenieOrg;
    if (!org) {
      // Unreachable: the guard attaches the resolved organization or throws.
      // Defensive, and it fails CLOSED — an unauthenticated body is never
      // treated as trusted just because a guard was mis-wired.
      throw new UnauthorizedException({ error: 'unauthorized' });
    }

    // `normalizeOpsgenie` is total by construction — it reads every field
    // defensively and throws for no input (see its header). The narrow try is
    // belt-and-braces around THAT contract only, and deliberately does not span
    // the dispatch below: a Landfall-side failure while opening an incident must
    // surface as the contract's 503, not be laundered into a 202 that tells
    // Opsgenie the alert was handled when no room exists.
    let normalized: NormalizedOpsgenieAction;
    try {
      normalized = normalizeOpsgenie(asRecord(body), new Date().toISOString());
    } catch {
      return IGNORED;
    }

    // The one field the whole feature keys on. Without it there is nothing to
    // link an incident to and no way to recognize a redelivery, so there is
    // nothing safe to do except accept and drop it (FR-007's posture, applied
    // to a malformed body rather than an unlinked alert).
    if (normalized.opsgenieAlertId.length === 0) {
      return IGNORED;
    }

    if (normalized.action !== OPSGENIE_CREATE_ACTION) {
      // Acknowledge/Close land here TODAY and become `recorded` in US2. Every
      // other value Opsgenie sends — including ones it has not invented yet —
      // stays here permanently, which is why the normalizer hands the action
      // over verbatim instead of deciding what counts as recognized.
      return IGNORED;
    }

    return this.openOrAttach(org, normalized);
  }

  /**
   * The `Create` open-or-attach path (task T014/#390).
   *
   * Exactly three outcomes, and the order matters:
   *
   * 1. A link whose incident is STILL OPEN → `attached`, and **nothing is
   *    written**. This is the common case in production: Opsgenie re-fires
   *    `Create` for an alert that is still alive, and a second war room for one
   *    ongoing condition is the duplicate-incident bug epic #189 names.
   * 2. A link whose incident is no longer open → open a FRESH incident. The
   *    alert fired again after the last one was resolved, which is a new
   *    occurrence and deserves its own room.
   * 3. No link at all → open a fresh incident.
   *
   * "Open" is read through the timeline fold every other status read uses
   * (`OpsgenieLinkService.isIncidentOpen`), not a second notion invented here.
   *
   * A LANDFALL-SIDE FAILURE STILL SURFACES AS THE CONTRACT'S 503, and that is
   * load-bearing rather than incidental: it is what makes Opsgenie retry a
   * delivery whose incident was never opened. Nothing in this method converts a
   * failure into a 202 — a `Create` answered "handled" when no room exists is
   * an alert that woke a human into a war room that isn't there.
   */
  protected async openOrAttach(
    org: OpsgenieOrg,
    normalized: NormalizedOpsgenieAction,
  ): Promise<OpsgenieIngestResponse> {
    try {
      const link = await this.links.findLink(
        org.id,
        normalized.opsgenieAlertId,
      );

      if (link && (await this.links.isIncidentOpen(org.id, link.incidentId))) {
        return { outcome: 'attached', incidentId: link.incidentId };
      }

      // Cases 2 and 3 open a room the same way and differ only in what happens
      // to the link row: case 2 re-points the one that already exists (the
      // unique constraint refuses a second), case 3 inserts it. Passing that
      // distinction down keeps the decision here, where the lookup that
      // established it happened, rather than re-deriving it inside a write.
      //
      // The incident id travels with it, not just "there was a link": the two
      // reads above ran in their own short transactions, so between them and
      // the write a concurrent delivery can re-point the row. `relinkAlert`
      // swaps only while it still holds THIS value, and the loser rolls its
      // just-created incident back and 503s into a retry rather than leaving a
      // second open room nothing points at.
      const result = await this.triggers.ingestOpsgenie(
        normalized,
        org,
        link?.incidentId ?? null,
      );
      return { outcome: 'opened', incidentId: result.incidentId };
    } catch (error) {
      // The alert id is the caller's own and the slug names the organization
      // that authenticated — no payload content and nothing secret is logged.
      this.logger.error(
        `Opsgenie Create failed — org=${org.slug} alert=${normalized.opsgenieAlertId}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }
}

/** Narrows an unknown request body to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
