import { z } from 'zod';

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
} as const;

/** Union of the feature-002 timeline event type strings. */
export type TriggerEventType =
  (typeof TRIGGER_EVENT_TYPES)[keyof typeof TRIGGER_EVENT_TYPES];

/**
 * The trigger sources an incident can originate from.
 *
 * `edge-investigation` (story #192, task #235) is the odd one out and is meant
 * to be: the other three are a monitoring system saying "something is wrong",
 * while this one is a *person* saying "I am looking at production". It is
 * therefore a weaker signal by construction, and the incidents it opens are
 * PROVISIONAL — marked `edge.provisional` on the timeline and archived by the
 * sweep unless a second, independent signal lands. Keeping it in this enum
 * rather than inventing a parallel vocabulary is what lets it ride the existing
 * `TriggersService.ingest()` path unchanged.
 *
 * `opsgenie` (story #207) is the source stamped on an incident opened or
 * attached by the Opsgenie action webhook. NOTE: this is NOT the same enum as
 * the `TriggerSource` type in `libs/triggers/src/types.ts` (`datadog |
 * coralogix | grafana`), which serves feature 011's session-authenticated
 * `normalizeTrigger()` preview dispatcher. The two vocabularies genuinely
 * disagree; reconciling them is story #320's job, not this one's.
 */
export const TriggerSourceSchema = z.enum([
  'datadog',
  'cloudwatch',
  'manual',
  'edge-investigation',
  // Story #206 / task #238. A PagerDuty page is the strongest of the automated
  // signals in one specific respect: a HUMAN is already being woken up for it.
  'pagerduty',
  'opsgenie',
  // Story #412 / task #413. Coralogix reaches the SAME token-authenticated
  // `POST /triggers` surface Datadog and CloudWatch already use — it is a third
  // structural shape on one endpoint, not a new credential or a new route.
  //
  // This member is additive, which is what keeps it safe: every
  // `incident.triggered` payload written before this line still validates
  // unchanged, because widening a `z.enum` only ever admits more. It also
  // narrows (by one) the gap this doc comment describes above — `coralogix` now
  // exists in BOTH vocabularies. That is not the reconciliation story #320
  // owns, and it must not be mistaken for it: the two enums still disagree on
  // `grafana`, on `cloudwatch`, and on the severity vocabulary itself
  // (`SEV-1` vs `sev1`).
  'coralogix',
  // Feature 20260818 (GitHub source-control integration, US6, research D8(b)).
  // A critical GitHub signal (code-scanning/secret-scanning/Dependabot alert,
  // failed deploy-critical workflow run) reaches the SAME public webhook shape
  // as PagerDuty/Opsgenie's own controllers, stamped here rather than on the
  // OTHER `TriggerSource` union (`libs/triggers/src/types.ts`) — this is the
  // vocabulary that actually types `incident.triggered`, confirmed against
  // `NormalizedTrigger.source`'s own import in
  // `apps/core-api/src/triggers/triggers.types.ts`. Additive, same as
  // `coralogix` above — no existing payload is invalidated.
  'github',
  // Feature 20260819-121117 (Sentry integration). A Sentry issue-alert webhook
  // reaches the SAME shared, ingest-token-authenticated `POST /triggers` surface
  // Datadog/CloudWatch/Coralogix already use — a fourth structural shape on one
  // endpoint, not a new credential or a new route (research.md Decision 3/4).
  // Additive, same as `coralogix`/`github` above — no existing payload is
  // invalidated by widening this enum.
  'sentry',
  // 20260824-otel-collector (US3, FR-008). Alertmanager firing on a Prometheus rule reaches its
  // own dedicated webhook (`POST /triggers/alertmanager`), authenticated by a per-organization
  // shared secret header (Opsgenie's model — a static header, since Alertmanager cannot compute
  // an HMAC) rather than the shared token-authenticated `POST /triggers` surface. Additive, same
  // as every member above — no existing payload is invalidated by widening this enum.
  // `libs/triggers/src/types.ts`'s separate `TriggerSource` union is NOT touched (research.md R5).
  'alertmanager',
  // 20260905-104436-buzz-acp-integration (US4, FR-019). A Buzz workflow's `call_webhook` step
  // reaches its own dedicated webhook (`POST /triggers/buzz/:slug`), authenticated by a
  // per-organization shared secret header (the Opsgenie/Alertmanager model — Buzz's
  // `call_webhook` cannot sign a request). Additive, same as every member above — no existing
  // payload is invalidated by widening this enum. `libs/triggers/src/types.ts`'s separate
  // `TriggerSource` union is NOT touched (research.md R6).
  'buzz',
  // 20260906-204144-data-source-sdk (US4, research R7). A hosted data source speaking the
  // Landfall Source Protocol opens an incident by POSTing `SourceTriggerPayload`
  // (`landfallSource: 'remote'`) to the SAME token-authenticated `POST /triggers` surface
  // Datadog/CloudWatch/Coralogix/Sentry already use: the last, narrowest branch of that
  // sniff chain, not a new credential or a new route. Each remote connection keeps its own
  // identity through `externalRef.system: 'remote:<connectionId>'`. Additive, same as every
  // member above; no existing payload is invalidated by widening this enum, and
  // `libs/triggers/src/types.ts`'s separate `TriggerSource` union is NOT touched.
  'remote',
]);
export type TriggerSource = z.infer<typeof TriggerSourceSchema>;

/** A resolved entity reference as embedded in a timeline payload. */
export const EventEntityRefSchema = z.object({
  kind: z.string(),
  id: z.string(),
});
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

/** `incident.triggered` payload. */
export const IncidentTriggeredPayloadSchema = z.object({
  source: TriggerSourceSchema,
  title: z.string(),
  entity: EventEntityRefSchema,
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
  ingest: z.enum(['token', 'session', 'sns', 'pagerduty', 'opsgenie', 'github', 'alertmanager', 'buzz']),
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

/** Response of every trigger ingest path, per trigger-api.yaml `TriggerResult`. */
/**
 * 20260904-090804: what the ingest decided. `opened` answers 201, the rest 200.
 * `ignored` carries a `reason` and empty `incidentId`/`workspaceUrl`.
 */
export type TriggerOutcome = 'opened' | 'attached' | 'recorded' | 'ignored';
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
