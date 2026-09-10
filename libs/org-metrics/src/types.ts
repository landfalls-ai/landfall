// @landfall/org-metrics types (feature 019b). Pure inputs/outputs for the org
// dashboard's operational metrics. All timestamps are RFC 3339 / ISO 8601 strings
// (the DomainEvent.occurredAt shape); durations are milliseconds. Nothing here
// touches the store — callers pass already-projected incident timelines.

/** Minimal timeline event shape the metrics fold needs (ordered by seq ascending). */
export interface MetricEvent {
  /** Dotted event type, e.g. `incident.opened`, `status.changed`. */
  type: string;
  /** When the change occurred (ISO 8601). */
  occurredAt: string;
  /** Event body; `status`/`severity` read when present. */
  payload?: Record<string, unknown>;
}

/** One incident: its id + its timeline events (ascending by seq/time). */
export interface IncidentTimeline {
  incidentId: string;
  events: MetricEvent[];
}

/** Per-incident derived lifecycle timing (ms durations; null when not reached). */
export interface IncidentMetrics {
  incidentId: string;
  openedAt: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  /** ms from opened → first engagement (status moved off "open"). */
  timeToAcknowledgeMs: number | null;
  /** ms from opened → first resolved-like status. */
  timeToResolveMs: number | null;
  status: string | null;
  severity: string | null;
  /** True while the incident has no resolved-like terminal status. */
  open: boolean;
}

/** Org-level rollup over a set of incidents. */
export interface OrgMetrics {
  totalIncidents: number;
  openIncidents: number;
  resolvedIncidents: number;
  /** Mean time to acknowledge over incidents that were acknowledged (ms; null if none). */
  mttaMs: number | null;
  /** Mean time to resolve over incidents that were resolved (ms; null if none). */
  mttrMs: number | null;
  /** Count of incidents per severity value (as seen in the timeline; not normalized). */
  bySeverity: Record<string, number>;
  /** Count of incidents per current status value. */
  byStatus: Record<string, number>;
  /**
   * Count of incidents excluded from every field above (demo + self-
   * monitoring, feature 036 FR-013 / feature 040 FR-015 — see
   * `isExcludedFromMetrics`). 20260826-org-metrics-clarity FR-007: additive
   * field so the UI can disclose that a filter is in effect instead of
   * silently applying one.
   */
  excludedIncidentCount: number;
}

/** How to classify a `status.changed` value. Defaults are sensible but overridable. */
export interface StatusClassification {
  /** Status values that mean the incident is resolved/terminal. */
  resolvedStatuses: string[];
}

export const DEFAULT_RESOLVED_STATUSES = ['resolved', 'closed', 'mitigated', 'recovered', 'done'];
