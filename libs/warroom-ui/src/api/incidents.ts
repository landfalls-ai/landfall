// Incident event backbone: create, timeline append/read, projected state.
import { fetchJson, fetchResponse, incidentPath, orgPath, parseError } from './client';

/** Feature 20260818 (incident-lifecycle-workflows): mirrors the core-api
 * `LifecycleStage` union (`apps/core-api/src/incidents/incident-events.ts`) —
 * a separate axis from `status`, not a replacement. */
export type LifecycleStage = 'triggered' | 'converging' | 'mitigating' | 'landfall';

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
  /**
   * 639-incident-classification: the incident's classification. Present on
   * EVERY response this interface backs (create + list), unlike the
   * tile-fields group below — it rides the same denormalized-column path as
   * `title`/`status`/`severity` above (see `IncidentView`'s own doc comment,
   * `apps/core-api/src/incidents/incidents.service.ts`), not the separate
   * marker-event fold the tile fields use. `null` = unclassified.
   */
  category: string | null;
  /** `false` = `category` (if non-null) is only an unreviewed auto-suggestion.
   * `true` = a human explicitly confirmed or set this value. Always `false`
   * when `category` is `null`. */
  categoryConfirmed: boolean;
  /**
   * The incident-tile fields, present on LIST responses only: the server
   * folds them from each page's creation-time marker events so the dashboard
   * renders its per-row badges without a `GET .../state` per row. (That
   * per-row read used to fire ~50 concurrent requests per page load —
   * enough alone to trip the deployed per-IP edge rate limit and surface as
   * CORS/429 failures in the console.) Absent on create responses.
   */
  selfMonitoring?: boolean;
  alertSource?: string | null;
  alertContext?: string | null;
  alertEntity?: { kind: string; id: string } | null;
  /** specs/20261002-124029-practice-rooms: `true` for a demo room (folded from
   * `demo.marked`). Absent on servers that predate the fold. */
  synthetic?: boolean;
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
  /**
   * Feature 20260921-101054 (FR-018), CLIENT-ONLY: `true` on the optimistic
   * echo `useComposer` inserts into the events cache the instant a member
   * sends, before the server has confirmed it. Never present on a row read
   * from the API or pushed over the socket; replaced by the real row (same
   * `seq`) when that arrives — see `reconcile` in `hooks/eventsPolling.ts`.
   */
  pending?: boolean;
}

/** The projected incident state envelope (a fold over the timeline). */
export interface IncidentState {
  incidentId?: string;
  throughSeq?: number;
  state?: {
    title?: string | null;
    status?: string | null;
    severity?: string | null;
    /** 2026-09-28: a trigger's `severity.proposed`, never the decided value. */
    proposedSeverity?: string | null;
    proposedSeverityBasis?: string | null;
    /** 2026-09-28: the description given when the incident was declared. */
    description?: string | null;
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
    /** Feature 20260818 (incident-lifecycle-workflows): a separate axis from
     * `status`, not a replacement — see StageControl.tsx/useIncidentMeta.ts. */
    stage?: LifecycleStage | null;
    /**
     * 639-incident-classification: the incident's classification —
     * `security`/`infra`/`app` today, or `null`/absent = unclassified. See
     * `categoryConfirmed` below; never treat a non-null `category` as
     * decided without checking it.
     */
    category?: string | null;
    /** `false`/absent = `category` is only an unreviewed auto-suggestion;
     * `true` = a human confirmed or set it. Always false/absent when
     * `category` is null/absent. */
    categoryConfirmed?: boolean;
    [key: string]: unknown;
  };
}

export interface AppendEventInput {
  type: string;
  expectedSeq: number;
  payload: Record<string, unknown>;
}

/**
 * 2026-09-28 (room copy and declare): what the Declare dialog sends. The
 * server records it on the incident's own `incident.opened` (seq 0) with who
 * declared it; every field is optional on the wire, the dialog requires the
 * title.
 */
export interface CreateIncidentInput {
  title?: string;
  severity?: string;
  description?: string;
}

export async function createIncident(slug: string, input?: CreateIncidentInput): Promise<Incident> {
  return fetchJson(`${orgPath(slug)}/incidents`, input ? { method: 'POST', body: input } : { method: 'POST' });
}

/** A bounded page of incidents plus an opaque cursor for the next one (feature 048). */
export interface IncidentPage {
  items: Incident[];
  nextCursor: string | null;
}

export async function listIncidents(
  slug: string,
  opts?: { limit?: number; cursor?: string; status?: 'open' | 'closed' | 'all'; q?: string },
): Promise<IncidentPage> {
  const params = new URLSearchParams();
  if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts?.cursor !== undefined) params.set('cursor', opts.cursor);
  // specs/20261018-ui-overhaul (R8): server-side Open / Closed / All and search;
  // `all` is the server's default, so it is not sent.
  if (opts?.status && opts.status !== 'all') params.set('status', opts.status);
  if (opts?.q?.trim()) params.set('q', opts.q.trim());
  const qs = params.toString();
  return fetchJson(`${orgPath(slug)}/incidents${qs ? `?${qs}` : ''}`);
}

/**
 * Reads the incident timeline. `sinceSeq`, when given, asks the server for
 * only the events with `seq` strictly greater (the same delta-read the edge
 * bridge's durable cursor uses) — the war room's reconciliation poll passes
 * its highest cached seq so a steady-state poll transfers nothing instead of
 * re-downloading a multi-thousand-event timeline every tick.
 */
export async function getIncidentEvents(
  slug: string,
  id: string,
  sinceSeq?: number,
  /**
   * Feature 20260921-101054 (FR-020, research R6): `limit` (1..500) caps the
   * page; given WITHOUT `sinceSeq` the server returns the newest `limit` rows
   * below `beforeSeq` (default: the newest rows). The room's first fetch asks
   * for the newest 200 and "load older" walks back with `beforeSeq` = the
   * lowest cached seq. Response shape unchanged: a bare array, ascending.
   */
  page?: { limit?: number; beforeSeq?: number },
): Promise<IncidentEvent[]> {
  const params = new URLSearchParams();
  if (sinceSeq !== undefined) params.set('sinceSeq', String(sinceSeq));
  if (page?.limit !== undefined) params.set('limit', String(page.limit));
  if (page?.beforeSeq !== undefined) params.set('beforeSeq', String(page.beforeSeq));
  const qs = params.toString();
  return fetchJson(`${incidentPath(slug, id)}/events${qs ? `?${qs}` : ''}`);
}

/**
 * Feature 20260921-101054 (FR-018): the append path reports the HTTP status
 * alongside the server message, because the composer's retry policy is
 * "retry ONCE on 409 (expectedSeq stale), never on anything else" — and a
 * bare `Error` message cannot be told apart from a 400/403 reliably. Still an
 * `Error` with the same message `fetchJson` would have thrown, so every
 * existing caller (`useHumanEvent`'s regex included) is unaffected.
 */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** True for the server's `expectedSeq stale` answer (a 409), by status first
 * and by message as a fallback for an error that lost its status on the way. */
export function isSeqConflict(err: unknown): boolean {
  if (err instanceof ApiRequestError) return err.status === 409;
  const msg = err instanceof Error ? err.message : String(err);
  return /expectedSeq stale|\b409\b/i.test(msg);
}

export async function appendIncidentEvent(
  slug: string,
  id: string,
  input: AppendEventInput,
): Promise<TimelineEvent> {
  const res = await fetchResponse(`${incidentPath(slug, id)}/events`, { method: 'POST', body: input });
  if (!res.ok) throw new ApiRequestError(await parseError(res), res.status);
  return (await res.json()) as TimelineEvent;
}

// Feature 20260817-095429 (war-room review fixes): the human-only decision
// events, as thin wrappers over the ONE append path. Resolution/reopen ride the
// `status.changed` event the backbone already folds (`projectState`), the
// header clock already freezes on (`lib/incidentEnd.ts`), and the server already
// emails a resolved notice for; pins and applied-externally are additive
// events folded client-side (features/warroom/pins.ts, remediationStatus.ts).
// The server refuses all of these from an edge/guest principal (403) and
// stamps the acting member's displayName onto them.

export function resolveIncident(slug: string, id: string, expectedSeq: number, note?: string): Promise<TimelineEvent> {
  const payload: Record<string, unknown> = { status: 'resolved' };
  if (note && note.trim()) payload.note = note.trim();
  return appendIncidentEvent(slug, id, { type: 'status.changed', expectedSeq, payload });
}

export function reopenIncident(slug: string, id: string, expectedSeq: number): Promise<TimelineEvent> {
  return appendIncidentEvent(slug, id, { type: 'status.changed', expectedSeq, payload: { status: 'open' } });
}

// Feature 20260818 (incident-lifecycle-workflows): advancing an incident's
// lifecycle stage is a human decision too, same shape as resolve/reopen
// above — the server refuses it from an edge/guest principal (403).
export function advanceStage(slug: string, id: string, expectedSeq: number, stage: string): Promise<TimelineEvent> {
  return appendIncidentEvent(slug, id, { type: 'stage.changed', expectedSeq, payload: { stage } });
}

// 639-incident-classification (FR-006/FR-007): confirming or overriding an
// incident's classification is a human decision, same shape as resolve/
// reopen/advanceStage above — the server refuses it from an edge/guest
// principal (403). Confirming a suggestion as-is and overriding it to a
// different value are the SAME event (spec.md Clarifications) — the caller
// just passes the same value already suggested.
export function setIncidentCategory(
  slug: string,
  id: string,
  expectedSeq: number,
  category: string,
  previousCategory: string | null,
): Promise<TimelineEvent> {
  return appendIncidentEvent(slug, id, {
    type: 'category.changed',
    expectedSeq,
    payload: { category, previousCategory },
  });
}

// 2026-09-28 (room copy and declare): setting the incident's severity of
// record, from the header's severity chip. Accepting a trigger's proposal is
// the same event with the proposed value. Human-only on the server (403 from
// an edge/guest principal, `displayName` stamped), and the payload is
// validated there (sev1..sev4).
export function setIncidentSeverity(
  slug: string,
  id: string,
  expectedSeq: number,
  severity: string,
  previous: string | null,
): Promise<TimelineEvent> {
  return appendIncidentEvent(slug, id, {
    type: 'severity.changed',
    expectedSeq,
    payload: { severity, previous },
  });
}

export function pinWidget(slug: string, id: string, expectedSeq: number, sourceSeq: number): Promise<TimelineEvent> {
  return appendIncidentEvent(slug, id, { type: 'widget.pinned', expectedSeq, payload: { sourceSeq } });
}

export function unpinWidget(slug: string, id: string, expectedSeq: number, sourceSeq: number): Promise<TimelineEvent> {
  return appendIncidentEvent(slug, id, { type: 'widget.unpinned', expectedSeq, payload: { sourceSeq } });
}

/**
 * What a person records when they applied a suggestion outside Landfall
 * (2026-09-28). Every suggestion can be recorded, Beacon's and any agent's.
 */
export interface MarkAppliedInput {
  /** Seq of the suggestion event itself (`remediation.proposed` or
   * `edge.action.proposed`); the server checks it names one. */
  sourceSeq: number;
  /** Set for one of Beacon's suggestions so the reducer and the seq-keyed
   * projections agree; the server fills it in when it is left out. */
  remediationId?: string;
  /** What the person did, in their own words. */
  action: string;
  /** Optional note beside it. */
  note?: string;
}

export function markAppliedExternally(
  slug: string,
  id: string,
  expectedSeq: number,
  input: MarkAppliedInput,
): Promise<TimelineEvent> {
  const payload: Record<string, unknown> = { sourceSeq: input.sourceSeq };
  if (input.action.trim()) payload.action = input.action.trim();
  if (input.note && input.note.trim()) payload.note = input.note.trim();
  if (input.remediationId) payload.remediationId = input.remediationId;
  return appendIncidentEvent(slug, id, { type: 'remediation.applied-externally', expectedSeq, payload });
}

export async function getIncidentState(slug: string, id: string): Promise<IncidentState> {
  return fetchJson(`${incidentPath(slug, id)}/state`);
}
