// Incident event backbone: create, timeline append/read, projected state.
import { fetchJson, incidentPath, orgPath } from './client';

/** An incident row (denormalized read-model projected from its timeline). */
export interface Incident {
  id: string;
  createdAt: string;
  /** Feature 031: stable per-org number; `displayId` = "{org name} {number}". */
  number?: number;
  displayId?: string;
  title: string | null;
  status: string | null;
  severity: string | null;
}

/** A single appended timeline event. */
export interface TimelineEvent {
  id?: string;
  incidentId?: string;
  seq?: number;
  type?: string;
  actorType?: string;
  actorId?: string;
  payload?: Record<string, unknown>;
  occurredAt?: string;
}

/** A timeline event as read back from GET .../events (type/payload present). */
export interface IncidentEvent {
  seq?: number;
  type: string;
  actorType?: string;
  actorId?: string;
  payload: Record<string, unknown>;
  occurredAt?: string;
}

/** The projected incident state envelope (a fold over the timeline). */
export interface IncidentState {
  incidentId?: string;
  throughSeq?: number;
  state?: {
    title?: string | null;
    status?: string | null;
    severity?: string | null;
    /** Feature 031: per-org number + "{org name} {number}" human-readable id. */
    number?: number | null;
    displayId?: string | null;
    /**
     * Feature 040 (FR-015): true once a `selfmon.marked` event has folded —
     * this incident is about Landfall's own infrastructure, not the customer's.
     * Orthogonal to `synthetic` (the demo incident): never both true.
     */
    selfMonitoring?: boolean;
    /**
     * The incident tile: which integration produced the alert that opened
     * this incident (`incident.triggered.source` — e.g. `datadog`,
     * `cloudwatch`, `pagerduty`, `opsgenie`, `coralogix`, `edge-investigation`),
     * or `null`/absent for a hand-declared incident with no trigger event.
     */
    alertSource?: string | null;
    /** The trigger normalizer's free-text summary of the alert — the tile's "context". */
    alertContext?: string | null;
    /** The entity the alert resolved to, e.g. `{kind: "service", id: "checkout-service"}`. */
    alertEntity?: { kind: string; id: string } | null;
    [key: string]: unknown;
  };
}

export interface AppendEventInput {
  type: string;
  expectedSeq: number;
  payload: Record<string, unknown>;
}

export async function createIncident(slug: string): Promise<Incident> {
  return fetchJson(`${orgPath(slug)}/incidents`, { method: 'POST' });
}

/** A bounded page of incidents plus an opaque cursor for the next one (feature 048). */
export interface IncidentPage {
  items: Incident[];
  nextCursor: string | null;
}

export async function listIncidents(
  slug: string,
  opts?: { limit?: number; cursor?: string },
): Promise<IncidentPage> {
  const params = new URLSearchParams();
  if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts?.cursor !== undefined) params.set('cursor', opts.cursor);
  const qs = params.toString();
  return fetchJson(`${orgPath(slug)}/incidents${qs ? `?${qs}` : ''}`);
}

export async function getIncidentEvents(slug: string, id: string): Promise<IncidentEvent[]> {
  return fetchJson(`${incidentPath(slug, id)}/events`);
}

export async function appendIncidentEvent(
  slug: string,
  id: string,
  input: AppendEventInput,
): Promise<TimelineEvent> {
  return fetchJson(`${incidentPath(slug, id)}/events`, { method: 'POST', body: input });
}

export async function getIncidentState(slug: string, id: string): Promise<IncidentState> {
  return fetchJson(`${incidentPath(slug, id)}/state`);
}
