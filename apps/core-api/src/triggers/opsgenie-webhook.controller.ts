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
// ─── SCOPE OF THIS TASK (T013) ──────────────────────────────────────────────
// This is the dispatch skeleton. `Create` routes to {@link
// OpsgenieWebhookController.openOrAttach}, which task T014 (#390) implements
// against `OpsgenieLinkService` + `TriggersService.ingestOpsgenie`; until then
// it fails LOUDLY with the contract's 503 rather than quietly returning
// `ignored`, because a silently-swallowed Create is an alert that paged a human
// and opened no war room — the exact failure this feature exists to prevent.
// Acknowledge/Close are `ignored` here and become `recorded` in US2 (T017-T022).
//
// CONSEQUENCE FOR SEQUENCING, worth stating plainly: T015 (#391) registers this
// controller on `TriggersModule` and so makes the route reachable. Landing T015
// before T014 would put a 503-on-Create endpoint in front of a customer's
// Opsgenie integration. Merge T014 first, or the two together.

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
  OpsgenieWebhookGuard,
  type OpsgenieOrg,
  type OpsgenieWebhookRequest,
} from './opsgenie-webhook.guard';
import { normalizeOpsgenie } from './normalize';
import type { NormalizedOpsgenieAction } from './triggers.types';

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

@Controller()
export class OpsgenieWebhookController {
  private readonly logger = new Logger(OpsgenieWebhookController.name);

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
   * The `Create` open-or-attach path — **the T014 (#390) seam**.
   *
   * When implemented it: looks the alert id up via `OpsgenieLinkService.findLink`;
   * returns `{outcome:"attached", incidentId}` with no further writes when the
   * linked incident is still open; otherwise opens a fresh incident through
   * `TriggersService.ingestOpsgenie` and writes the link row in the SAME
   * transaction, returning `{outcome:"opened", incidentId}`.
   *
   * Until then it raises the contract's Landfall-side-failure 503. That is the
   * deliberate choice over returning `ignored`: 503 tells Opsgenie to retry the
   * delivery, so a Create that arrives during the window between this task and
   * T014 is deferred rather than lost, and it is impossible to mistake a
   * half-built dispatch for a working one in any environment.
   */
  protected async openOrAttach(
    org: OpsgenieOrg,
    normalized: NormalizedOpsgenieAction,
  ): Promise<OpsgenieIngestResponse> {
    // Names the deferred delivery in the log so that a 503 seen in an
    // environment where T015 landed first is self-explaining rather than a
    // mystery 5xx on a public endpoint. The alert id is the caller's own and the
    // slug identifies the organization that authenticated — no payload content
    // and nothing secret goes to the log line.
    this.logger.warn(
      `Opsgenie Create deferred: open-or-attach unimplemented (T014/#390) — org=${org.slug} alert=${normalized.opsgenieAlertId}`,
    );
    throw new ServiceUnavailableException({ error: 'unavailable' });
  }
}

/** Narrows an unknown request body to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
