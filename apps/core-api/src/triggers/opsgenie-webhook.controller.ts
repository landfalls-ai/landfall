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
// `TriggersService.ingestOpsgenie` (T014/#390). `Acknowledge`/`Close` route to
// {@link OpsgenieWebhookController.recordAction}, which appends the matching
// event to the room the alert is already linked to (T020/#396) — US2. Every
// other action Opsgenie sends is `ignored`.
//
// This controller, its guard and `OpsgenieLinkService` are registered on
// `TriggersModule` (T015/#391), which is what makes the route reachable at all.
// T014 and T015 landed together on purpose: registering the route while
// open-or-attach was still the 503 stub would have put a permanently-failing
// endpoint in front of a customer's Opsgenie integration.
//
// ─── THE RESPONSE TABLE, ROW BY ROW (T027/#405) ─────────────────────────────
// `contracts/opsgenie-webhook.md` is the authoritative list of every
// status/body this route may produce. Each row is named here against the exact
// condition that produces it, so a future edit that makes two rows reachable
// from one condition — or leaves a row with no producer — is visible as a
// mismatch against a list rather than something to re-derive by reading the
// method:
//
//   401 {error:"unauthorized"}   → `OpsgenieWebhookGuard`, uniform for every
//                                  rejection cause (T026/#404). Never produced
//                                  here; the defensive re-throw below covers a
//                                  mis-wired route, not a rejected credential.
//   202 {outcome:"opened"}       → `Create`, and either no link at all or a
//                                  link whose incident is no longer open.
//   202 {outcome:"attached"}     → `Create` with a link whose incident is still
//                                  open. Writes nothing.
//   202 {outcome:"recorded"}     → `Acknowledge`/`Close` on a LINKED alert: the
//                                  matching event is appended to that room
//                                  (T020/#396). Never accompanied by a status
//                                  change — FR-008.
//   202 {outcome:"ignored"}      → four distinct conditions, all funnelled
//                                  through the ONE `IGNORED` constant so they
//                                  cannot drift apart in shape: a body the
//                                  normalizer refused, a body with no usable
//                                  `alert.alertId`, an action this route does
//                                  not dispatch on, and an `Acknowledge`/`Close`
//                                  for an alert with NO link (FR-007) — that
//                                  last one produced inside `recordAction`
//                                  rather than by the arm below, because only
//                                  the link lookup can tell the two apart, and
//                                  the only one of the four that also writes a
//                                  durable audit row (see below).
//   503 {error:"unavailable"}    → a Landfall-side failure on EITHER write path
//                                  (`Create`'s open-or-attach, or the
//                                  Acknowledge/Close append). Deliberately the
//                                  one non-2xx an authenticated caller can
//                                  provoke: it is what makes Opsgenie retry a
//                                  delivery whose room was never opened, or
//                                  whose event never reached the timeline.
//
// RECORDED DIVERGENCE, carried over from #402's operator decision: the table's
// "malformed body" row names *unparseable JSON* alongside a missing
// `alert.alertId`, but an unparseable body is refused by the Express JSON body
// parser registered in `main.ts` — that is middleware, so it runs BEFORE
// `OpsgenieWebhookGuard` reads the secret. There is no such thing as an
// authenticated request with an unparseable body, and answering 202 there would
// hand a 202 to a caller holding no credential at all. It stays a 400, matching
// the sibling posture `pagerduty-body-limit.ts` documents for oversized bodies.
//
// WHY EVERY IGNORED PATH LOGS (T027/#405). "Accepted and dropped" is the right
// answer to Opsgenie and a terrible one to the operator debugging why their
// integration appears to do nothing: without a server-side record, a webhook
// wired to the wrong Opsgenie action type or delivering a payload with no alert
// id is indistinguishable from one that was never called. The levels differ by
// how actionable each is — an unusable body is a `warn` (someone should look), a
// merely-undispatched action is a `debug` (Opsgenie sends many, and this is the
// designed outcome, not a fault).
//
// WHY THE UNLINKED Acknowledge/Close ALSO WRITES AN AUDIT ROW (T011/#427), and
// the other three ignored paths do not. Spec 054's edge case is explicit that an
// authenticated update-shaped delivery for an id nobody has seen is "either
// attached to a match or accepted as a no-op, never silently dropped without an
// audit trail" — and the PagerDuty half of the same task already discharges it,
// writing `pagerduty.event.ignored {reason:'no_linked_incident'}` for the
// identical case. Opsgenie was the outlier: it answered `ignored` and wrote
// nothing at all, so an operator whose webhook is delivering only Ack/Close (a
// subscription configured without the `Create` action) had no server-side
// evidence that anything arrived. A log line alone would not close that: logs
// are level-gated and expire, and this is the one ignored path that carries a
// fact about the ORGANIZATION's integration rather than about one malformed
// request.
//
// WHAT KEEPS IT FROM BECOMING A WRITE AMPLIFIER, the concern `WebhookRejection‑
// Audit` exists for: this row is only reachable by a caller that already proved
// it holds this organization's own webhook secret. An unauthenticated flood is
// refused by the guard and never reaches here, so the aggregation that class
// applies to rejections would be buying nothing on this path.
//
// IT IS TARGETED AT THE ORGANIZATION, NOT AT AN INCIDENT. There is no incident —
// that is the whole condition — so `targetType: 'incident', targetId: null`
// would file a fact about an integration under a room that does not exist, and
// would collide with T016's standing assertion that no incident-targeted audit
// action names Opsgenie. That assertion guards against a SECOND vocabulary for
// "what opened this room"; this row describes a delivery that opened nothing.

import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Optional,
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
import { TRIGGER_EVENT_TYPES } from '@landfall/contracts';
import { normalizeOpsgenie } from './normalize';
import type { NormalizedOpsgenieAction } from './triggers.types';
import {
  OpsgenieLinkService,
  type OpsgenieActionEventType,
} from './opsgenie-link.service';
import { TriggersService } from './triggers.service';
import { AuditService } from '@landfall/observability';
import { IntegrationsService } from '../integrations/integrations.service';
import { PagingLinkService } from '../comms/paging-link.service';
import { AppConfigService } from '@landfall/config';

/** The Opsgenie action values this story dispatches on. Everything else no-ops. */
export const OPSGENIE_CREATE_ACTION = 'Create';

/**
 * The two Opsgenie actions that append to a room that already exists, mapped to
 * the event each one becomes (T020/#396).
 *
 * A lookup table rather than a chain of `if`s because the mapping IS the
 * requirement — `Acknowledge` appends `opsgenie.alert.acknowledged`, `Close`
 * appends `opsgenie.alert.closed`, never the other type and never both — and a
 * table makes a future third action a row rather than a branch.
 *
 * Keys are matched EXACTLY, like `OPSGENIE_CREATE_ACTION`: `acknowledge` in
 * lower case is not this action, it is an unrecognized one, and it takes the
 * ignored arm. Opsgenie's own casing is stable; guessing at variants would mean
 * this endpoint deciding what counts as an Opsgenie action, which is the
 * judgement the normalizer deliberately declines to make.
 *
 * A `Map` AND NOT AN OBJECT LITERAL, which matters more here than it reads. The
 * key is `payload.action`, handed over verbatim from a fully attacker-controlled
 * body — so a plain-object lookup answers for every `Object.prototype` member
 * too: `OPSGENIE_ACTION_EVENTS['constructor']` is a truthy function, and an
 * action of `"constructor"` or `"toString"` would take the dispatch arm carrying
 * a value that is not an event type at all. A `Map` has no prototype chain to
 * inherit through, so an unknown key is a miss and nothing else.
 */
const OPSGENIE_ACTION_EVENTS: ReadonlyMap<string, OpsgenieActionEventType> =
  new Map<string, OpsgenieActionEventType>([
    ['Acknowledge', TRIGGER_EVENT_TYPES.OPSGENIE_ALERT_ACKNOWLEDGED],
    ['Close', TRIGGER_EVENT_TYPES.OPSGENIE_ALERT_CLOSED],
  ]);

/**
 * The body of every authenticated response, per
 * `specs/052-opsgenie-webhook-ingest/contracts/opsgenie-webhook.md`.
 *
 * `incidentId` is present only for the outcomes that name a room. It is safe to
 * return: the caller has already proved it holds this organization's own webhook
 * secret, so it learns nothing it could not ask Opsgenie for.
 */
export interface OpsgenieIngestResponse {
  // specs/20260910-222116-maintenance-suppression-windows (epic #201, M2): an active maintenance
  // window matched this delivery's scope — no incident opened.
  outcome: 'opened' | 'attached' | 'recorded' | 'ignored' | 'suppressed';
  incidentId?: string;
}

/** The single shared no-op answer. Deliberately one object shape, one place. */
const IGNORED: OpsgenieIngestResponse = { outcome: 'ignored' };

/**
 * The audit action for an `Acknowledge`/`Close` naming an alert with no link
 * (task T011/#427). Named after the PagerDuty half of the same task,
 * `pagerduty.event.ignored`, so the two providers answer one question in one
 * vocabulary rather than two.
 *
 * Exported so the tests assert the string the controller actually writes: an
 * audit action is read by name, from outside this file, by anyone querying the
 * log — a typo silently produces rows nobody's filter finds.
 */
export const OPSGENIE_ACTION_IGNORED_AUDIT = 'opsgenie.action.ignored';

@ApiTags(OPENAPI_TAG_TRIGGERS)
@Controller()
export class OpsgenieWebhookController {
  private readonly logger = new Logger(OpsgenieWebhookController.name);

  constructor(
    private readonly links: OpsgenieLinkService,
    private readonly triggers: TriggersService,
    private readonly audit: AuditService,
    // 195-paging-sync: optional so any existing spec constructing this
    // controller positionally (without these two) keeps compiling — a missing
    // dependency degrades to "no room-link note drafted" / "no self-authored
    // check", never a hard failure of the webhook itself.
    @Optional() private readonly integrations?: IntegrationsService,
    @Optional() private readonly pagingLinks?: PagingLinkService,
    @Optional() private readonly appConfig?: AppConfigService,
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
    } catch (error) {
      // Unreachable by construction — `normalizeOpsgenie` reads every field
      // defensively and its header states it never throws. Kept because the
      // failure direction matters more than the likelihood: if that contract is
      // ever broken, this endpoint must degrade to the accepted no-op rather
      // than to a 5xx that teaches Opsgenie to retry a body it can only send
      // again unchanged. Logged at `error` precisely BECAUSE it should be
      // impossible: a silent 202 here would hide a broken normalizer forever.
      this.logger.error(
        `Opsgenie normalizer threw — org=${org.slug}: ${(error as Error).message}`,
      );
      return IGNORED;
    }

    // The one field the whole feature keys on. Without it there is nothing to
    // link an incident to and no way to recognize a redelivery, so there is
    // nothing safe to do except accept and drop it (FR-007's posture, applied
    // to a malformed body rather than an unlinked alert).
    if (normalized.opsgenieAlertId.length === 0) {
      // The reachable half of the contract's "malformed body" row, and the one
      // an operator can actually act on: a webhook delivering payloads with no
      // alert id will never open a room, and nothing else in the system would
      // ever say so.
      this.logger.warn(
        `Opsgenie delivery ignored — no alert.alertId in body; ` +
          `org=${org.slug} action=${safeLabel(normalized.action)}`,
      );
      return IGNORED;
    }

    if (normalized.action === OPSGENIE_CREATE_ACTION) {
      return this.openOrAttach(org, normalized);
    }

    const actionEvent = OPSGENIE_ACTION_EVENTS.get(normalized.action);
    if (actionEvent !== undefined) {
      return this.recordAction(org, normalized, actionEvent);
    }

    // Every action value Opsgenie sends that is not one of the three above —
    // including ones it has not invented yet — stays here permanently, which is
    // why the normalizer hands the action over verbatim instead of deciding
    // what counts as recognized.
    //
    // `debug`, not `warn`: this is the designed outcome for the majority of an
    // active Opsgenie account's traffic (AddNote, AddTag, AssignOwnership, …),
    // so warning would bury the row above in noise on a healthy system.
    this.logger.debug(
      `Opsgenie action not dispatched — org=${org.slug} ` +
        `action=${safeLabel(normalized.action)} alert=${safeLabel(normalized.opsgenieAlertId)}`,
    );
    return IGNORED;
  }

  /**
   * The `Acknowledge`/`Close` path (task T020/#396) — US2's half of this route.
   *
   * Two outcomes, and which one you get depends only on whether the alert is
   * linked to a room:
   *
   * 1. Linked → the matching event is appended to THAT room and the answer is
   *    `recorded`. Which event is decided by `OPSGENIE_ACTION_EVENTS` before
   *    this method is entered, so it cannot append the wrong one.
   * 2. Not linked → `ignored`, and no timeline event and no link row are
   *    written (FR-007) — but the delivery IS recorded, as an audited no-op
   *    (T011/#427; see the header for why this ignored path and no other). The
   *    common case in a real account, not an error: alerts acknowledged before
   *    anyone looked, and alerts that predate the integration, never opened a
   *    Landfall room to append to.
   *
   * NEITHER OUTCOME EVER CHANGES THE INCIDENT'S OWN STATUS (FR-008). A `Close`
   * says Opsgenie closed its alert; whether the war room is resolved stays a
   * human's decision (Principle V), and this method reaches no code that could
   * decide otherwise — `OpsgenieLinkService.recordAction` appends one of two
   * event types and nothing else.
   *
   * A LANDFALL-SIDE FAILURE IS THE CONTRACT'S 503, exactly as on the `Create`
   * path. `contracts/opsgenie-webhook.md` scopes that row to "Landfall-side
   * failure (DB unavailable, etc.)" and not to one action, and the honest
   * reason is the same in both directions: answering `recorded` for an append
   * that did not happen tells Opsgenie the fact is on the timeline when it is
   * not, and Opsgenie is the only party that can send it again.
   */
  protected async recordAction(
    org: OpsgenieOrg,
    normalized: NormalizedOpsgenieAction,
    eventType: OpsgenieActionEventType,
  ): Promise<OpsgenieIngestResponse> {
    try {
      const result = await this.links.recordAction(
        org,
        normalized.opsgenieAlertId,
        eventType,
        normalized.actionAt,
        normalized.actor,
      );

      if (result.outcome === 'ignored') {
        // The link miss (FR-007) — the ONLY outcome `recordAction` reports as
        // `ignored`, so this branch cannot be entered by a delivery that did
        // reach a room.
        await this.auditUnlinkedAction(org, normalized, eventType);
      }
      if (result.outcome === 'self-authored') {
        // 195-paging-sync (M6): recognized as Landfall's own echo — no timeline
        // event, but its own audit reason, distinct from the no-link case above.
        // `outcome: 'recorded'` on the WIRE response deliberately, not a new
        // public enum value (`contracts/opsgenie-webhook.md`'s established
        // vocabulary): from Opsgenie's side of this exchange the fact IS already
        // reflected in the linked room (Landfall wrote it there itself) — the
        // internal distinction exists for the audit trail, not for the caller.
        await this.auditSelfAuthoredEcho(org, normalized, eventType, result.incidentId);
        return { outcome: 'recorded', incidentId: result.incidentId };
      }

      return result;
    } catch (error) {
      // The alert id is the caller's own and the slug names the organization
      // that authenticated — no payload content and nothing secret is logged.
      this.logger.error(
        `Opsgenie ${eventType} failed — org=${org.slug} ` +
          `alert=${safeLabel(normalized.opsgenieAlertId)}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }

  /**
   * Record an `Acknowledge`/`Close` for an alert with no link as an audited
   * no-op (task T011/#427, spec 054's "never silently dropped without an audit
   * trail" edge case). The header explains why this ignored path earns a
   * durable row and the other three do not.
   *
   * NEVER THROWS, and that is load-bearing rather than defensive habit: the
   * caller runs inside the try whose catch answers 503, and a 503 makes Opsgenie
   * redeliver. A failed audit write would then turn an accepted no-op into an
   * infinite retry of a delivery there was never anything to do with — the audit
   * would have caused the outage it exists to make visible. The same trade
   * `PagerDutyWebhookService.record` makes, for the same reason.
   *
   * The metadata carries the alert id through the SAME `safeLabel` bound the log
   * lines use. It is the caller's own id and not secret, but it is also fully
   * attacker-controlled free text once someone holds a valid secret for their
   * own organization, and an audit row is a durable place to put an unbounded
   * string.
   */
  private async auditUnlinkedAction(
    org: OpsgenieOrg,
    normalized: NormalizedOpsgenieAction,
    eventType: OpsgenieActionEventType,
  ): Promise<void> {
    // `debug`, matching the undispatched-action line: an Opsgenie account
    // legitimately fires Acknowledge and Close on alerts that predate the
    // integration, so this is the designed outcome for ordinary traffic and
    // would bury the actionable `warn` above if it were one. The durable
    // record is the audit row; this line is for following one delivery.
    this.logger.debug(
      `Opsgenie ${eventType} ignored — no linked alert; org=${org.slug} ` +
        `alert=${safeLabel(normalized.opsgenieAlertId)}`,
    );

    try {
      await this.audit.record({
        tenantId: org.id,
        actorType: 'system',
        actorId: 'opsgenie',
        action: OPSGENIE_ACTION_IGNORED_AUDIT,
        // The organization, never an incident — there is no incident, which is
        // the whole condition being recorded.
        targetType: 'organization',
        targetId: org.id,
        // `allowed`: the delivery authenticated and was accepted. A `denied`
        // here would file ordinary, correct traffic alongside genuine refusals
        // and make the log read as though something were being turned away.
        outcome: 'allowed',
        metadata: {
          reason: 'no_linked_alert',
          eventType,
          opsgenieAlertId: safeLabel(normalized.opsgenieAlertId),
        },
      });
    } catch (error) {
      this.logger.warn(
        `failed to audit ${OPSGENIE_ACTION_IGNORED_AUDIT} — org=${org.slug}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** M6 counterpart to {@link auditUnlinkedAction} — a self-authored echo of
   * Landfall's own write, recognized and skipped. Never throws, for the same
   * reason `auditUnlinkedAction` never does: a failed audit write must not turn
   * an accepted, correctly-handled delivery into a 503 that makes Opsgenie
   * redeliver it. */
  private async auditSelfAuthoredEcho(
    org: OpsgenieOrg,
    normalized: NormalizedOpsgenieAction,
    eventType: OpsgenieActionEventType,
    incidentId: string,
  ): Promise<void> {
    this.logger.debug(
      `Opsgenie ${eventType} self-authored echo skipped — org=${org.slug} incident=${incidentId} alert=${safeLabel(normalized.opsgenieAlertId)}`,
    );
    try {
      await this.audit.record({
        tenantId: org.id,
        actorType: 'system',
        actorId: 'opsgenie',
        action: OPSGENIE_ACTION_IGNORED_AUDIT,
        targetType: 'incident',
        targetId: incidentId,
        outcome: 'allowed',
        metadata: { reason: 'self_authored_echo', eventType, opsgenieAlertId: safeLabel(normalized.opsgenieAlertId) },
      });
    } catch (error) {
      this.logger.warn(`failed to audit self-authored echo — org=${org.slug}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** FR-006 (room-link note, at most once) — mirrors the PagerDuty half
   * (`PagerDutyWebhookService.draftRoomLinkNoteIfEligible`). Drafts — never
   * auto-approves — unless one has already been sent for this link or OG
   * writes are not enabled. Every failure is swallowed and logged: this must
   * never turn an authentic, successfully-processed OG delivery into a 503. */
  private async draftRoomLinkNoteIfEligible(org: OpsgenieOrg, incidentId: string, opsgenieAlertId: string): Promise<void> {
    if (!this.integrations || !this.pagingLinks || !this.appConfig) return;
    try {
      const status = await this.integrations.getPagingWriteStatus(org.slug);
      const roomUrl = `${this.appConfig.webBaseUrl}/o/${org.slug}/incidents/${incidentId}`;
      await this.pagingLinks.draftRoomLinkNoteIfEligible(org.slug, incidentId, 'opsgenie', opsgenieAlertId, roomUrl, status.opsgenie.writeEnabled);
    } catch (error) {
      this.logger.warn(`opsgenie room-link note draft skipped — org=${org.slug} incident=${incidentId}: ${(error as Error).message}`);
    }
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
        // 195-paging-sync (FR-006): a re-delivered `Create` is exactly the
        // "re-triggering the link event" case the at-most-once check exists
        // for — safe to call on every attach, not just the first.
        await this.draftRoomLinkNoteIfEligible(org, link.incidentId, normalized.opsgenieAlertId);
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
      // M2 (senior design review): an earlier draft returned `outcome: 'opened'`
      // unconditionally, regardless of `result.outcome` — a suppressed call would have reported
      // `outcome: 'opened'` with an empty `incidentId`. Branch on the real outcome instead.
      if (result.outcome === 'suppressed') {
        return { outcome: 'suppressed' };
      }
      await this.draftRoomLinkNoteIfEligible(org, result.incidentId, normalized.opsgenieAlertId);
      return { outcome: 'opened', incidentId: result.incidentId };
    } catch (error) {
      // The alert id is the caller's own and the slug names the organization
      // that authenticated — no payload content and nothing secret is logged.
      this.logger.error(
        `Opsgenie Create failed — org=${org.slug} alert=${safeLabel(normalized.opsgenieAlertId)}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }
}

/**
 * A body-derived value, made safe to concatenate into a log line.
 *
 * Every value this is applied to comes out of a fully attacker-controlled
 * payload — anyone holding a valid secret for their OWN organization chooses
 * the `action` string and the alert id. Written verbatim into a line-oriented
 * log, a value containing a newline forges a second log entry, and one carrying
 * ANSI escapes can rewrite what an operator sees in a terminal tailing the
 * stream. Neither is a Landfall-side compromise, but both make the log stop
 * being evidence, which is the only reason these lines exist (T027/#405).
 *
 * So: control characters (which is what `\n`, `\r` and `\x1b` are) collapse to
 * `.`, and the result is capped — an `action` of a megabyte of text would
 * otherwise let a delivery Landfall deliberately ignores dominate the log
 * volume, and log volume is itself an alarmed, budgeted resource here
 * (feature 039's daily `IncomingBytes` alarm).
 *
 * An empty value renders as `<empty>` rather than as nothing, so
 * `action=` followed by the next field cannot be misread as a truncated line.
 */
function safeLabel(value: string, max = 64): string {
  if (value.length === 0) return '<empty>';
  // Escape-sequence spelling rather than the literal characters, so the class
  // stays readable in a diff and cannot be silently damaged in transit.
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '.');
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

/** Narrows an unknown request body to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
