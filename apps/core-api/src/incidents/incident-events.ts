// Typed incident timeline event vocabulary + the pure state projection (US7).
//
// The timeline (append-only `TimelineEvent` rows) is the authoritative source of
// truth for an incident; its current — or any historical — state is a *fold*
// over those events (FR-016/FR-031). This module defines the small set of event
// types the backbone understands and the pure `projectState` reducer used by
// both the read endpoint (`GET .../state`) and the read-model updater that keeps
// the denormalized `Incident` columns in sync on every append.

/** The dotted event types the incident projection folds over. */
export const INCIDENT_EVENT_TYPES = [
  'incident.opened',
  'status.changed',
  'severity.changed',
  'demo.marked',
] as const;

/** Union of the recognized incident timeline event types. */
export type IncidentEventType = (typeof INCIDENT_EVENT_TYPES)[number];

/** The projected read-model of an incident (a fold over its timeline). */
export interface IncidentState {
  /** Human title, set when the incident is opened. */
  title: string | null;
  /** Lifecycle status: `open` on open, then whatever `status.changed` sets. */
  status: string | null;
  /** Severity, set on open and mutated by `severity.changed`. */
  severity: string | null;
  /**
   * Feature 031: the stable per-org incident number, stamped into the
   * `incident.opened` payload at append time so it is event-sourced/replayable.
   * `null` until an `incident.opened` event carrying it has been applied (the
   * read endpoint also falls back to the persisted column).
   */
  number: number | null;
  /**
   * Feature 036: true once a `demo.marked` event has been folded — the ONE
   * first-run guided demo incident, and every other incident this projection
   * has ever seen is real. Never set any other way; org-level metrics/counts
   * filter on this unconditionally (FR-013).
   */
  synthetic: boolean;
}

/** Minimal shape the fold needs from a timeline event (order by `seq`). */
export interface ProjectableEvent {
  type: string;
  payload: Record<string, unknown>;
}

/** The empty/initial state before any event has been applied. */
export function emptyState(): IncidentState {
  return { title: null, status: null, severity: null, number: null, synthetic: false };
}

/** Reads an integer field from an event payload, or `null` when absent/invalid. */
function readInt(
  payload: Record<string, unknown>,
  key: string,
): number | null {
  const value = payload[key];
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** Reads a string field from an event payload, or `null` when absent. */
function readString(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

/** Reads a boolean field from an event payload, or `null` when absent/invalid. */
function readBoolean(
  payload: Record<string, unknown>,
  key: string,
): boolean | null {
  const value = payload[key];
  return typeof value === 'boolean' ? value : null;
}

/**
 * Applies a single event to `state`, returning the next state. Unknown event
 * types are ignored (forward-compatible: the stream may carry types this
 * projection does not model). Pure — never mutates its input.
 */
export function applyEvent(
  state: IncidentState,
  event: ProjectableEvent,
): IncidentState {
  switch (event.type) {
    case 'incident.opened':
      return {
        ...state,
        title: readString(event.payload, 'title') ?? state.title,
        status: readString(event.payload, 'status') ?? 'open',
        severity: readString(event.payload, 'severity') ?? state.severity,
        number: readInt(event.payload, 'number') ?? state.number,
      };
    case 'status.changed':
      return {
        ...state,
        status: readString(event.payload, 'status') ?? state.status,
      };
    case 'severity.changed':
      return {
        ...state,
        severity: readString(event.payload, 'severity') ?? state.severity,
      };
    case 'demo.marked':
      return {
        ...state,
        synthetic: readBoolean(event.payload, 'synthetic') ?? state.synthetic,
      };
    default:
      return state;
  }
}

/**
 * Folds an ordered list of events into the projected incident state. Callers
 * pass events already ordered by `seq` (ascending); slicing the stream at a
 * point (`throughSeq`) yields the historical state as-of that point (FR-031).
 */
export function projectState(events: ProjectableEvent[]): IncidentState {
  return events.reduce(applyEvent, emptyState());
}
