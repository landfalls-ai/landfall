// alertmanager-webhook.controller.ts — `POST /triggers/alertmanager` (20260824-otel-collector,
// US3, contracts/alertmanager-webhook.md).
//
// Publicly reachable (FR-008a) — the same address a real external customer's own
// Prometheus/Alertmanager deployment would call. Not gated by network location; gated entirely
// by `AlertmanagerWebhookGuard`'s shared secret. Like `POST /triggers/opsgenie` it carries no
// session and no bearer token: Alertmanager's `webhook_configs` receiver cannot be made to
// present an Authorization header shaped any other way, so authentication is proof that the
// caller holds THIS organization's own webhook secret, and nothing else. By the time any code
// here runs, the tenant is already resolved and attached to the request.
//
// THE TENANT COMES FROM THE GUARD, NEVER FROM THE BODY — same posture as every other webhook
// controller in this directory, and for the same reason: the payload is fully attacker-controlled
// once someone holds a valid secret for their OWN organization.
//
// WHY EVERY AUTHENTICATED ANSWER IS A 2xx. Alertmanager retries a non-2xx delivery with backoff,
// so a `resolved` batch, an unrecognized schema `version`, or a body the normalizer cannot make
// sense of are all `202 {outcome:"ignored"}` — accepted, recorded as nothing, never retried. The
// ONLY non-2xx this controller can produce is the guard's uniform 401 and a 503 for a genuine
// Landfall-side failure — the one case where "please send it again" is the honest answer.
//
// THE RESPONSE TABLE (contracts/alertmanager-webhook.md), row by row:
//
//   401 {error:"unauthorized"}                → `AlertmanagerWebhookGuard`, uniform for every
//                                                rejection cause.
//   202 {outcome:"opened", incidentId, ...}    → `status:"firing"` and no open incident carries
//                                                this `groupKey`.
//   202 {outcome:"attached", incidentId, ...}  → `status:"firing"` and an incident already does.
//                                                Writes nothing.
//   202 {outcome:"ignored"}                    → `status:"resolved"`; an unrecognized `version`;
//                                                or a body with no usable `groupKey`. ONE constant
//                                                (mirrors `OpsgenieWebhookController`'s `IGNORED`)
//                                                so the three shapes cannot drift apart.
//   503 {error:"unavailable"}                  → a genuine Landfall-side failure while
//                                                opening/attaching.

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
import type { ExternalTriggerRef } from '@landfall/contracts';
import {
  AlertmanagerWebhookGuard,
  type AlertmanagerWebhookRequest,
} from './alertmanager-webhook.guard';
import { normalizeAlertmanager } from './normalize';
import { TriggersService } from './triggers.service';

/** Alertmanager's own payload schema version this feature speaks. Anything else is accepted and
 * ignored rather than 4xx'd (data-model.md's `AlertmanagerWebhookPayload`). */
export const ALERTMANAGER_SCHEMA_VERSION = '4';

/** The body of every authenticated response. `incidentId`/`workspaceUrl` are present only for
 * the outcomes that name a room — safe to return, since the caller already proved it holds this
 * organization's own webhook secret. */
export interface AlertmanagerIngestResponse {
  outcome: 'opened' | 'attached' | 'ignored';
  incidentId?: string;
  workspaceUrl?: string;
}

/** The single shared no-op answer. Deliberately one object shape, one place. */
const IGNORED: AlertmanagerIngestResponse = { outcome: 'ignored' };

@Controller()
export class AlertmanagerWebhookController {
  private readonly logger = new Logger(AlertmanagerWebhookController.name);

  constructor(private readonly triggers: TriggersService) {}

  /**
   * `POST /triggers/alertmanager` — contracts/alertmanager-webhook.md.
   *
   * Rate-limited at 60/min, the same budget `OpsgenieWebhookController` gives its own webhook —
   * a single Alertmanager instance can plausibly fire/re-notify/resolve across several
   * concurrently-firing alert groups.
   */
  @Post('triggers/alertmanager')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @UseGuards(AlertmanagerWebhookGuard)
  @HttpCode(202)
  async ingest(
    @Req() request: AlertmanagerWebhookRequest,
    @Body() body: unknown,
  ): Promise<AlertmanagerIngestResponse> {
    const org = request.alertmanagerOrg;
    if (!org) {
      // Unreachable: the guard attaches the resolved organization or throws. Defensive, and it
      // fails CLOSED — an unauthenticated body is never treated as trusted just because a guard
      // was mis-wired.
      throw new UnauthorizedException({ error: 'unauthorized' });
    }

    const payload = asRecord(body);

    // `version` — anything but the schema version this feature speaks is accepted and ignored
    // (data-model.md), never a 4xx: Alertmanager cannot renegotiate its own payload shape, and a
    // 4xx here would just provoke a retry storm of the same unrecognized shape forever.
    const version = typeof payload['version'] === 'string' ? payload['version'] : undefined;
    if (version !== ALERTMANAGER_SCHEMA_VERSION) {
      this.logger.warn(
        `Alertmanager delivery ignored — unrecognized version=${safeLabel(version ?? '<absent>')}; org=${org.slug}`,
      );
      return IGNORED;
    }

    const status = typeof payload['status'] === 'string' ? payload['status'] : undefined;
    if (status !== 'firing') {
      // `resolved` (or any other value) opens nothing (FR-008/data-model.md — a resolution
      // signal, if ever surfaced, is a distinct timeline event on the ALREADY-linked incident,
      // never a status change; not implemented in this feature, per the Opsgenie precedent's own
      // FR-008 constraint).
      this.logger.debug(`Alertmanager delivery ignored — status=${safeLabel(status ?? '<absent>')}; org=${org.slug}`);
      return IGNORED;
    }

    const groupKey = typeof payload['groupKey'] === 'string' ? payload['groupKey'].trim() : '';
    if (groupKey.length === 0) {
      // The one field this whole feature keys on for dedup. Without it there is nothing to
      // attach a repeat notification to, and nothing safe to do except accept and drop it —
      // mirrors `OpsgenieWebhookController`'s identical posture for a missing `alert.alertId`.
      this.logger.warn(`Alertmanager delivery ignored — no groupKey in body; org=${org.slug}`);
      return IGNORED;
    }

    // `normalizeAlertmanager` is total by construction — reads every field defensively and never
    // throws (see its own header). The narrow try is belt-and-braces around THAT contract only,
    // and deliberately does not span the dispatch below: a Landfall-side failure while opening
    // an incident must surface as the contract's 503, not be laundered into a 202.
    let normalized: ReturnType<typeof normalizeAlertmanager>;
    try {
      normalized = normalizeAlertmanager(payload);
    } catch (error) {
      // Unreachable by construction — kept for the same reason `OpsgenieWebhookController`'s
      // identical guard is: if that contract is ever broken, this endpoint must degrade to the
      // accepted no-op rather than a 5xx that teaches Alertmanager to retry a body it can only
      // send again unchanged.
      this.logger.error(
        `Alertmanager normalizer threw — org=${org.slug}: ${(error as Error).message}`,
      );
      return IGNORED;
    }

    const externalURL = typeof payload['externalURL'] === 'string' ? payload['externalURL'] : undefined;
    const externalRef: ExternalTriggerRef = {
      system: 'alertmanager',
      // The ATTACH identity — stable across every repeat notification for this still-firing
      // group (data-model.md's decision).
      id: groupKey,
      // The REPLAY identity — distinct from the attach id for the same reason PagerDuty's
      // incident-id/event-id pair are (pagerduty.service.ts's own header comment). Alertmanager's
      // payload carries no per-delivery id of its own, so this is derived from the group key plus
      // the batch's own alert count/labels — stable across an IDENTICAL redelivery, distinct
      // across genuinely different notifications for the same group.
      deliveryId: `${groupKey}:${deliveryFingerprint(payload)}`,
      ...(externalURL ? { url: externalURL } : {}),
    };

    try {
      const result = await this.triggers.ingestAlertmanager(normalized, org, groupKey, externalRef);
      return {
        outcome: result.outcome,
        incidentId: result.incidentId,
        workspaceUrl: result.workspaceUrl,
      };
    } catch (error) {
      this.logger.error(
        `Alertmanager ingest failed — org=${org.slug} groupKey=${safeLabel(groupKey)}: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException({ error: 'unavailable' });
    }
  }
}

/**
 * A stable-per-delivery fingerprint distinguishing one Alertmanager notification batch from
 * another for the SAME group — the replay identity `externalRef.deliveryId` needs, alongside the
 * `id`/attach identity. Alertmanager's own payload has no dedicated delivery id (unlike GitHub's
 * `X-GitHub-Delivery` header or PagerDuty's event id), so this is derived from what a repeat
 * notification for an UNCHANGED alert set will reproduce byte-for-byte: the count of alerts in
 * this batch plus the first alert's own fingerprint (Alertmanager's own per-alert identity).
 * Not cryptographic and not required to be — this field is a replay hint, not a security boundary.
 */
function deliveryFingerprint(payload: Record<string, unknown>): string {
  const alerts = Array.isArray(payload['alerts']) ? (payload['alerts'] as unknown[]) : [];
  const first = asRecord(alerts[0]);
  const fingerprint = typeof first['fingerprint'] === 'string' ? first['fingerprint'] : 'none';
  return `${alerts.length}-${fingerprint}`;
}

/** A body-derived value, made safe to concatenate into a log line — same discipline
 * `opsgenie-webhook.controller.ts`'s `safeLabel` documents (control characters collapse, length
 * is capped) for the same reason: every value here comes from a fully attacker-controlled
 * payload, once someone holds a valid secret for their OWN organization. */
function safeLabel(value: string, max = 64): string {
  if (value.length === 0) return '<empty>';
  const cleaned = value.replace(/[ -]/g, '.');
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

/** Narrows an unknown request body to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
