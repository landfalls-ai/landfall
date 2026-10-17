import { z } from 'zod';
import { TRIGGER_SOURCES } from './trigger-sources';
import { IncidentTriggeredLinksSchema } from './dto/room-events';
import { EntityRefSchema } from './entity';

// New TimelineEvent `type` values emitted by feature 002 onto feature 001's
// existing append-only timeline (no schema change). See
// specs/002-trigger-telemetry-sim/contracts/timeline-events.md. Every payload
// carries provenance so no timeline entry is unsourced (constitution IV).

/** The dotted timeline event types introduced by feature 002. */
export const TRIGGER_EVENT_TYPES = {
  /** First event on a triggered incident (FR-002). */
  INCIDENT_TRIGGERED: 'incident.triggered',
  /** Auto-proposed severity derived from the trigger (FR-003). */
  SEVERITY_PROPOSED: 'severity.proposed',
  /** A monitored signal crossed a threshold during a scenario (FR-020). */
  SIGNAL_THRESHOLD_CROSSED: 'signal.threshold_crossed',
  /** A correlated deploy/config/infra change surfaced for the entity (FR-020). */
  CHANGE_DETECTED: 'change.detected',
  /**
   * Opsgenie says the linked alert was acknowledged (story #207, FR-008).
   *
   * Deliberately NOT folded into the generic `status.changed`: "Opsgenie
   * acknowledged this alert" is a fact about Opsgenie, and must stay
   * distinguishable from a human changing the incident's status inside
   * Landfall. Appended as a system actor, mirroring `selfmon.alert.raised` /
   * `selfmon.alert.recovered`.
   */
  OPSGENIE_ALERT_ACKNOWLEDGED: 'opsgenie.alert.acknowledged',
  /** Opsgenie says the linked alert was closed (story #207, FR-008). */
  OPSGENIE_ALERT_CLOSED: 'opsgenie.alert.closed',
  /**
   * 20260904-090804 (alert dedup and recovery): a provider notified again about
   * an alert that already has an open room (or reported no data). Appended to
   * the existing room; never opens one, never changes status or severity.
   */
  TRIGGER_REPEATED: 'trigger.repeated',
  /** The provider reports the alert recovered. Recorded on the open room;
   * resolving the incident stays a human decision (PagerDuty precedent). */
  TRIGGER_RECOVERED: 'trigger.recovered',
  /**
   * 639-incident-classification: the system's auto-classification of an
   * incident's "color" (security/infra/app), derived from the trigger's
   * source via `TRIGGER_SOURCE_CATEGORY_MAP` (`./incident-category.ts`).
   * Never authoritative on its own — see `category.changed` in
   * `dto/incidents.ts` for the human decision that confirms/overrides it.
   */
  CATEGORY_SUGGESTED: 'category.suggested',
} as const;

/** Union of the feature-002 timeline event type strings. */
export type TriggerEventType =
  (typeof TRIGGER_EVENT_TYPES)[keyof typeof TRIGGER_EVENT_TYPES];

/**
 * The trigger sources an incident can originate from.
 *
 * ONE VOCABULARY (pluggable-core US4, research.md R17; closes story #320). The
 * members live in `./trigger-sources.ts` — `TRIGGER_PROVIDER_IDS` (the webhook
 * providers, each backed by a `TriggerProvider` in
 * `apps/core-api/src/triggers/providers/`) plus `INTERNAL_TRIGGER_SOURCES`
 * (`manual`, `edge-investigation`: a person, not a monitoring system). This
 * schema is BUILT from that list rather than spelling the members again, so the
 * enum and the registered providers cannot drift: a registry test asserts
 * `TriggerSourceSchema.options` equals the registered ids plus the two internal
 * sources, and the closed-vocabulary test in `test/trigger-events.spec.ts`
 * asserts nothing else is admitted.
 *
 * `edge-investigation` (story #192, task #235) is the odd one out and is meant
 * to be: the others are a monitoring system saying "something is wrong", while
 * this one is a *person* saying "I am looking at production". It is therefore
 * a weaker signal by construction, and the incidents it opens are PROVISIONAL —
 * marked `edge.provisional` on the timeline and archived by the sweep unless a
 * second, independent signal lands. Keeping it in this enum rather than
 * inventing a parallel vocabulary is what lets it ride the existing
 * `TriggersService.ingest()` path unchanged.
 *
 * Widening this enum is always additive: every `incident.triggered` payload
 * written before a member was added still validates, because a wider `z.enum`
 * only ever admits more. The rule for admitting a member is R17's: a source
 * enters the vocabulary at the same time as a real ingest path for it, never
 * before (`grafana` was refused here for exactly that reason until its
 * provider existed).
 */
export const TriggerSourceSchema = z.enum(TRIGGER_SOURCES);
export type TriggerSource = z.infer<typeof TriggerSourceSchema>;

/** A resolved entity reference as embedded in a timeline payload. Feature
 * 20260921-112107: the ONE platform shape (`entity.ts`); `label` and
 * `relations` are optional so every existing `{kind, id}` payload still parses. */
export const EventEntityRefSchema = EntityRefSchema;
export type EventEntityRef = z.infer<typeof EventEntityRefSchema>;

/**
 * A reference back to the record in the external system that produced a trigger
 * (story #206). Deliberately generic rather than PagerDuty-shaped: Opsgenie and
 * the other pagers in epic #189 mirror the same two identities.
 */
export const ExternalTriggerRefSchema = z.object({
  /** Which external system, e.g. `pagerduty`. */
  system: z.string(),
  /** That system's stable id for the incident — the ATTACH identity. */
  id: z.string(),
  /** That system's id for this one delivery — the REPLAY identity. */
  deliveryId: z.string(),
  /** A link a responder can open, when the system provides one. */
  url: z.string().optional(),
});
export type ExternalTriggerRef = z.infer<typeof ExternalTriggerRefSchema>;

/**
 * specs/20261017-oncall-routing-autopage (senior design review 4): the alert
 * facts routing rules read, stamped once at ingest. Small and capped by
 * construction (at most 20 tags of 64 characters), and never the raw payload.
 */
export const IncidentRoutingFactsSchema = z.object({
  /** The proposed severity, `sev1`..`sev4`. */
  severity: z.string().max(16),
  /** The alert's own state (Datadog `alert_type`, CloudWatch `NewStateValue`, ...), when it states one. */
  state: z.string().max(64).optional(),
  /** The alert's own priority string, when it states one. */
  priority: z.string().max(64).optional(),
  tags: z.record(z.string().max(64), z.string().max(64)).optional(),
});
export type IncidentRoutingFacts = z.infer<typeof IncidentRoutingFactsSchema>;

/** `incident.triggered` payload. */
export const IncidentTriggeredPayloadSchema = z.object({
  source: TriggerSourceSchema,
  title: z.string(),
  /** 20260921-112107: optional; a title-only trigger carries a display placeholder but no `entityKey`. */
  entity: EventEntityRefSchema.optional(),
  /** 20260921-112107: `entityKey(entity)` when the entity came from a real hint (indexed for the resource page). */
  entityKey: z.string().optional(),
  rawSummary: z.string(),
  /**
   * Which credential path admitted the trigger.
   *
   * `token`   — feature 002/011's per-tenant ingest token (`POST /triggers`).
   * `session` — a signed-in user's manual trigger.
   * `sns`     — feature 040's `POST /triggers/aws-sns`, admitted by an RSA-SHA256
   *             SNS message signature plus an exact topic-ARN pin. A DIFFERENT
   *             KIND OF PROOF from the other two: it authenticates that AWS SNS
   *             published this on our topic, not that a caller knows a secret.
   * `pagerduty` — story #206's `POST /triggers/pagerduty/:slug`, admitted by an
   *             HMAC-SHA256 signature over the body, keyed by the tenant's own
   *             PagerDuty webhook signing secret.
   * `opsgenie` — story #207's `POST /triggers/opsgenie`, admitted by a per-org
   *             shared secret the tenant's Opsgenie webhook presents on every
   *             call. Kept distinct from `token` because it is a DIFFERENT
   *             credential with a different blast radius: it admits Opsgenie
   *             action payloads only, never the general ingest surface.
   */
  // Feature 20260818 (US6): 'github' added alongside the others — the same
  // additive z.enum widening as TriggerSourceSchema above; every existing
  // `incident.triggered` payload still validates unchanged.
  // 20260824-otel-collector (US3): 'alertmanager' added the same way — a distinct credential
  // (a per-organization shared secret on `POST /triggers/alertmanager`) with a distinct blast
  // radius, which is the same reason `opsgenie` is its own member rather than reusing `token`.
  // 20260905-104436-buzz-acp-integration (US4): 'buzz' added the same way — a distinct credential
  // (a per-organization shared secret on `POST /triggers/buzz/:slug`) with a distinct blast radius.
  // specs/20260825-vendor-status-watch (senior design review, M4): 'internal' — NOT
  // 'vendor-status'. This field documents which CREDENTIAL PATH admitted the trigger; a
  // background poller inside Landfall (the vendor-status watch) has none at all, unlike
  // `manual`/`edge-investigation` which both stamp 'session' because a human's own session
  // admitted them. 'internal' is reusable by any future poller-originated internal source without
  // inventing a new member each time — `source` (already carrying 'vendor-status' via
  // `INTERNAL_TRIGGER_SOURCES`) still answers WHERE the trigger came from.
  ingest: z.enum(['token', 'session', 'sns', 'pagerduty', 'opsgenie', 'github', 'alertmanager', 'buzz', 'grafana', 'internal']),
  /**
   * Story #206 / task #238 — WHICH external record this incident mirrors.
   *
   * Additive and optional, so every pre-existing `incident.triggered` payload
   * stays valid unchanged. This is what a follow-up delivery ATTACHES by: the
   * PagerDuty webhook handler looks for an incident whose `externalRef.id`
   * matches the paging tool's incident id rather than opening a second room.
   * `deliveryId` is the separate, per-delivery identity used for replay
   * rejection — see `libs/triggers/src/pagerduty.ts` for why the two must not be
   * the same field.
   */
  externalRef: ExternalTriggerRefSchema.optional(),
  /**
   * specs/20260921-101054-war-room-chat-context (FR-026): runbook / dashboard /
   * alert links a provider found on the alert (Alertmanager annotations,
   * Grafana panel URLs, PagerDuty links), ≤ 10. Additive and optional, so every
   * pre-existing `incident.triggered` payload stays valid unchanged. The runbook
   * reader fetches `kind: 'runbook'` entries for the first run; the room header
   * renders the rest.
   */
  links: IncidentTriggeredLinksSchema.optional(),
  /**
   * specs/20261017-oncall-routing-autopage (review 4): what routing rules read.
   * Additive and optional, so every pre-existing payload stays valid.
   */
  routing: IncidentRoutingFactsSchema.optional(),
});
export type IncidentTriggeredPayload = z.infer<
  typeof IncidentTriggeredPayloadSchema
>;

/** `severity.proposed` payload — `basis` is the provenance of the proposal. */
export const SeverityProposedPayloadSchema = z.object({
  severity: z.string(),
  /** Which payload fields/thresholds drove the proposal (provenance). */
  basis: z.string(),
});
export type SeverityProposedPayload = z.infer<
  typeof SeverityProposedPayloadSchema
>;

/** `signal.threshold_crossed` payload. */
export const SignalThresholdCrossedPayloadSchema = z.object({
  metric: z.string(),
  entity: EventEntityRefSchema,
  value: z.number(),
  threshold: z.number(),
  direction: z.enum(['above', 'below']),
  window: z.object({ from: z.string(), to: z.string() }),
  provenance: z.object({
    source: z.string(),
    query: z.record(z.string(), z.unknown()),
  }),
});
export type SignalThresholdCrossedPayload = z.infer<
  typeof SignalThresholdCrossedPayloadSchema
>;

/** Manual trigger request body (`POST /o/:slug/triggers`), per trigger-api.yaml. */
export const ManualTriggerSchema = z.object({
  title: z.string().min(1),
  /** A distribution id / ARN / service name hint for entity resolution. */
  entityHint: z.string().optional(),
  severity: z.enum(['sev1', 'sev2', 'sev3', 'sev4']).optional(),
});
export type ManualTrigger = z.infer<typeof ManualTriggerSchema>;

/** Response of every trigger ingest path, per trigger-api.yaml `TriggerResult`. That citation is
 * a point-in-time reference to `specs/002-trigger-telemetry-sim/contracts/trigger-api.yaml` and
 * needs no update for the `'suppressed'` member below (senior design review nit). */
/**
 * 20260904-090804: what the ingest decided. `opened` answers 201, the rest 200.
 * `ignored` carries a `reason` and empty `incidentId`/`workspaceUrl`.
 *
 * `'suppressed'` (specs/20260910-222116-maintenance-suppression-windows, epic #201): an active
 * maintenance window matched this trigger's scope and time — no incident opened, empty
 * `incidentId`/`workspaceUrl` like `'ignored'`. Every caller of a trigger-ingest method MUST
 * branch on this explicitly rather than assume "the call returned" means "opened" (senior design
 * review M2 — four callers originally did not).
 */
export type TriggerOutcome = 'opened' | 'attached' | 'recorded' | 'ignored' | 'suppressed';
export type TriggerIgnoredReason = 'no-open-incident' | 'replay';

export interface TriggerResult {
  outcome: TriggerOutcome;
  reason?: TriggerIgnoredReason;
  incidentId: string;
  tenantId: string;
  entity: EventEntityRef;
  proposedSeverity: string;
  workspaceUrl: string;
}

/** `trigger.repeated` payload (20260904-090804). */
export const TriggerRepeatedPayloadSchema = z.object({
  source: TriggerSourceSchema,
  externalRef: ExternalTriggerRefSchema,
  occurredAt: z.string(),
  message: z.string(),
  kind: z.enum(['repeat', 'no-data']),
  state: z.string().optional(),
});
export type TriggerRepeatedPayload = z.infer<typeof TriggerRepeatedPayloadSchema>;

/** `trigger.recovered` payload (20260904-090804). */
export const TriggerRecoveredPayloadSchema = z.object({
  source: TriggerSourceSchema,
  externalRef: ExternalTriggerRefSchema,
  occurredAt: z.string(),
  message: z.string(),
  state: z.string().optional(),
});
export type TriggerRecoveredPayload = z.infer<typeof TriggerRecoveredPayloadSchema>;

/** `change.detected` payload. */
export const ChangeDetectedPayloadSchema = z.object({
  changeType: z.enum(['deploy', 'config', 'infra']),
  at: z.string(),
  entity: EventEntityRefSchema,
  summary: z.string(),
  provenance: z.object({ source: z.string() }),
});
export type ChangeDetectedPayload = z.infer<typeof ChangeDetectedPayloadSchema>;

/**
 * Shared payload for BOTH `opsgenie.alert.acknowledged` and
 * `opsgenie.alert.closed` (story #207).
 *
 * One shape for two event types on purpose: the two facts differ only in which
 * thing happened, which the event `type` already carries — putting an `action`
 * discriminator in the payload as well would give downstream readers two places
 * to look for the same answer.
 */
export const OpsgenieAlertActionPayloadSchema = z.object({
  /** The Opsgenie alert id the action applies to (matches `OpsgenieAlertLink.opsgenieAlertId`). */
  opsgenieAlertId: z.string(),
  /**
   * When Opsgenie says the action occurred — Opsgenie's own timestamp, NOT our
   * receipt time. A redelivery of the same action therefore carries the same
   * `actionAt`, which is what lets a reader tell "acknowledged twice" from
   * "one acknowledgement delivered twice".
   */
  actionAt: z.string(),
});
export type OpsgenieAlertActionPayload = z.infer<
  typeof OpsgenieAlertActionPayloadSchema
>;

/**
 * `category.suggested` payload — the system's auto-classification at open
 * time (639-incident-classification, FR-002/FR-005).
 *
 * `category` is `z.string()`, NOT `IncidentCategorySchema` — deliberately
 * mirroring `SeverityProposedPayloadSchema.severity` above: the payload
 * carries whatever `suggestCategoryForSource` produced (always a real
 * `IncidentCategory` member in practice, since that function only returns
 * members of the vocabulary or `null` — and `null` means no event is
 * appended at all, see `incident-category.ts`), but the WIRE shape stays
 * open so a future wider vocabulary never needs a schema migration here.
 */
export const CategorySuggestedPayloadSchema = z.object({
  category: z.string(),
  /** The trigger source the suggestion was derived from (provenance). */
  source: TriggerSourceSchema,
});
export type CategorySuggestedPayload = z.infer<typeof CategorySuggestedPayloadSchema>;
