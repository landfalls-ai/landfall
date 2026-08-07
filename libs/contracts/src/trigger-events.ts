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
 */
export const TriggerSourceSchema = z.enum([
  'datadog',
  'cloudwatch',
  'manual',
  'edge-investigation',
  // Story #206 / task #238. A PagerDuty page is the strongest of the automated
  // signals in one specific respect: a HUMAN is already being woken up for it.
  'pagerduty',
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
   */
  ingest: z.enum(['token', 'session', 'sns', 'pagerduty']),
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
export interface TriggerResult {
  incidentId: string;
  tenantId: string;
  entity: EventEntityRef;
  proposedSeverity: string;
  workspaceUrl: string;
}

/** `change.detected` payload. */
export const ChangeDetectedPayloadSchema = z.object({
  changeType: z.enum(['deploy', 'config', 'infra']),
  at: z.string(),
  entity: EventEntityRefSchema,
  summary: z.string(),
  provenance: z.object({ source: z.string() }),
});
export type ChangeDetectedPayload = z.infer<typeof ChangeDetectedPayloadSchema>;
