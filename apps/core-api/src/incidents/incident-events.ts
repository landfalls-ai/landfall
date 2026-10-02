// Typed incident timeline event vocabulary + the pure state projection (US7).
//
// The timeline (append-only `TimelineEvent` rows) is the authoritative source of
// truth for an incident; its current — or any historical — state is a *fold*
// over those events (FR-016/FR-031). This module defines the small set of event
// types the backbone understands and the pure `projectState` reducer used by
// both the read endpoint (`GET .../state`) and the read-model updater that keeps
// the denormalized `Incident` columns in sync on every append.

import { isSyntheticIncident, SYNTHETIC_MARKER_EVENT_TYPES } from '@landfall/org-metrics';

/** The dotted event types the incident projection folds over. */
export const INCIDENT_EVENT_TYPES = [
  'incident.opened',
  'incident.triggered',
  'status.changed',
  'severity.changed',
  // 2026-09-28: folded into `proposedSeverity`, never into `severity`.
  'severity.proposed',
  'demo.marked',
  'selfmon.marked',
  'edge.provisional',
  'stage.changed',
  // 20260905-104436-buzz-acp-integration (data-model §4): what happened to one
  // outbound Buzz delivery. Recognized here so the vocabulary is complete; the
  // fold below deliberately ignores them (they never change incident state).
  'buzz.post.recorded',
  'buzz.post.failed',
  // 639-incident-classification: the system's auto-suggestion (never
  // authoritative alone) and a human's confirm/override decision.
  'category.suggested',
  'category.changed',
] as const;

/**
 * Feature 20260818 (incident-lifecycle-workflows): the four fixed lifecycle stages a workflow
 * configuration can attach steps to — deliberately a SEPARATE axis from `status` (open/resolved/
 * closed/...), not a replacement. An incident's `stage` can sit at `'triggered'`/`'converging'`/
 * `'mitigating'` independent of whether it's still open; reaching Landfall is NOT driven by this
 * field alone (see `stage.changed`'s fold comment below) — it's an OR against `isResolvedStatus`
 * in `incidents.service.ts`, resolved by the workflow step runner, not rewritten here.
 */
export type LifecycleStage = 'triggered' | 'converging' | 'mitigating' | 'landfall';

/** Union of the recognized incident timeline event types. */
export type IncidentEventType = (typeof INCIDENT_EVENT_TYPES)[number];

/**
 * The entity an alert resolved to, as folded from `incident.triggered.entity`
 * (20260921-112107: the contracts `EntityRef` shape, kept structurally so this
 * reducer stays dependency-light). `label` and `relations` are present only
 * when the payload carried them well-formed.
 */
export interface AlertEntity {
  kind: string;
  id: string;
  label?: string;
  relations?: Array<{ kind: string; id: string }>;
}

/** The projected read-model of an incident (a fold over its timeline). */
export interface IncidentState {
  /** Human title, set when the incident is opened. */
  title: string | null;
  /** Lifecycle status: `open` on open, then whatever `status.changed` sets. */
  status: string | null;
  /** Severity, set on open and mutated by `severity.changed`. */
  severity: string | null;
  /**
   * 2026-09-28 (room copy and declare): the latest severity a trigger
   * PROPOSED (`severity.proposed`), kept apart from {@link severity} on
   * purpose. A proposal is not a decision (Principle V, see the
   * `incident.triggered` case below), so it never becomes the severity of
   * record; the room header shows it AS a proposal a person can accept, which
   * is a `severity.changed`. `null` when nothing was ever proposed.
   */
  proposedSeverity: string | null;
  /** Why the latest proposal said what it did (`severity.proposed.basis`). */
  proposedSeverityBasis: string | null;
  /**
   * 2026-09-28: the short description a person gave when declaring the
   * incident (`incident.opened.description`), or `null`.
   */
  description: string | null;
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
  /**
   * Feature 040: true once a `selfmon.marked` event has been folded — this
   * incident is about LANDFALL'S OWN infrastructure (a CloudWatch alarm on the
   * platform arrived over the verified SNS ingest path) rather than a customer's.
   *
   * Orthogonal to {@link synthetic}, and never both true: `synthetic` means
   * "this never happened"; `selfMonitoring` means "this really happened, to us".
   * Both are excluded from product-usage metrics, but a self-monitoring incident
   * stays in the incident list AND in postmortems — it is a real incident
   * (data-model.md §3's table).
   */
  selfMonitoring: boolean;
  /**
   * Feature 040: the episode key of the alarm that opened this incident — the
   * CloudWatch `AlarmArn`, or `budget:<name>:<pct>` for an AWS Budgets
   * notification. `null` for every incident that is not self-monitoring. This is
   * what makes an open episode findable, so a repeat alarm appends here instead
   * of opening a second room (FR-003/FR-013).
   */
  alarmKey: string | null;
  /**
   * Story #192, task #235: true once an `edge.provisional` event has been
   * folded — this incident was opened by a member's DECLARED LOCAL
   * INVESTIGATION, not by anything reporting a fault, and is awaiting a second
   * signal. The sweep archives it if none arrives before {@link provisionalUntil}.
   *
   * Deliberately NOT the same axis as {@link synthetic} or {@link selfMonitoring}.
   * Those two say what an incident is ABOUT (nothing / us). This says how
   * strongly it is BELIEVED, and it is the only one of the three that a later
   * event is expected to settle: a corroborated provisional incident is an
   * ordinary incident with a marker in its history, which is why the sweep
   * clears nothing and this flag stays true forever once set. Read it as "opened
   * provisionally", never as "is currently provisional" — the latter is
   * `provisional && status !== 'archived'`.
   */
  provisional: boolean;
  /**
   * When the provisional grace window ends (ISO-8601), or `null`. Stamped into
   * the event payload at append time rather than computed by the sweep, so the
   * deadline is event-sourced and every replica agrees on it without a shared
   * clock (Principle III/IV).
   */
  provisionalUntil: string | null;
  /**
   * The incident tile feature: which integration produced the alert that
   * opened this incident, verbatim from `incident.triggered.source` (feature
   * 002's `TriggerSource` — `datadog` | `cloudwatch` | `pagerduty` | `opsgenie`
   * | `coralogix` | `edge-investigation` | `manual`). `null` for an incident
   * with no `incident.triggered` event at all — today that is only a
   * hand-declared incident (`DeclareIncidentButton`'s `POST .../incidents`),
   * which never appends one. Deliberately the raw enum value, not a
   * display label: labels are a presentation concern and belong in the one
   * web component that renders this, not folded into the timeline twice.
   */
  alertSource: string | null;
  /**
   * The free-text summary the trigger normalizer built for this alert
   * (`incident.triggered.rawSummary`) — the "context" half of the tile, e.g.
   * "Opsgenie alert (latency_p99): checkout-service p99 above 800ms". `null`
   * when there is no `incident.triggered` event.
   */
  alertContext: string | null;
  /**
   * The entity the alert resolved to (`incident.triggered.entity`) — a
   * `{kind, id}` pair such as `{kind: "service", id: "checkout-service"}`.
   * `null` when there is no `incident.triggered` event, or the trigger
   * resolved to no specific entity.
   */
  alertEntity: AlertEntity | null;
  /**
   * Feature 20260818 (incident-lifecycle-workflows): the incident's lifecycle stage, folded from
   * `stage.changed` events exactly like `severity` folds from `severity.changed` — a simple
   * override, no cross-field interaction. `null` until the first `stage.changed` append, read as
   * "not yet advanced past Triggered" (mirrors how `status: null` already reads as `'open'`).
   */
  stage: LifecycleStage | null;
  /**
   * 639-incident-classification (FR-001/FR-008): the incident's "color" —
   * `security`/`infra`/`app` today, or `null` if never suggested/set. Plain
   * `string | null`, NOT the closed `IncidentCategory` union — same open
   * shape as {@link status}/{@link severity}/{@link alertSource}, forward-
   * compatible with a category value a future release adds before this
   * projection is redeployed to recognize it (the `default` case below never
   * rejects an unrecognized event, and neither case here validates `category`
   * against a fixed vocabulary).
   */
  category: string | null;
  /**
   * `false` while {@link category} reflects only an unreviewed
   * `category.suggested` auto-suggestion; `true` once a human has confirmed
   * or overridden it via `category.changed`. ALWAYS `false` when `category`
   * is `null` — enforced by the `category.changed` case below refusing to
   * flip this to `true` on a malformed/missing/empty payload (never confirm
   * on nothing), not merely by convention.
   */
  categoryConfirmed: boolean;
}

/** Minimal shape the fold needs from a timeline event (order by `seq`). */
export interface ProjectableEvent {
  type: string;
  payload: Record<string, unknown>;
}

/** The empty/initial state before any event has been applied. */
export function emptyState(): IncidentState {
  return {
    title: null,
    status: null,
    severity: null,
    proposedSeverity: null,
    proposedSeverityBasis: null,
    description: null,
    number: null,
    synthetic: false,
    selfMonitoring: false,
    alarmKey: null,
    provisional: false,
    provisionalUntil: null,
    alertSource: null,
    alertContext: null,
    alertEntity: null,
    stage: null,
    category: null,
    categoryConfirmed: false,
  };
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
 * Reads an `{kind, id, label?, relations?}` entity ref field from an event
 * payload, or `null` when absent/malformed. Mirrors `EntityRefSchema`
 * structurally rather than importing `@landfall/contracts`'s zod schema here —
 * this fold is a pure, dependency-light reducer and a shape check is all it
 * needs. 20260921-112107: `label` and the one-level `relations` are KEPT when
 * present and well-formed (a malformed member is dropped, never coerced);
 * a malformed `kind`/`id` still yields `null`.
 */
function readEntity(
  payload: Record<string, unknown>,
  key: string,
): AlertEntity | null {
  const value = payload[key];
  if (
    value &&
    typeof value === 'object' &&
    typeof (value as { kind?: unknown }).kind === 'string' &&
    typeof (value as { id?: unknown }).id === 'string'
  ) {
    const v = value as { kind: string; id: string; label?: unknown; relations?: unknown };
    const out: AlertEntity = { kind: v.kind, id: v.id };
    if (typeof v.label === 'string' && v.label.length > 0) out.label = v.label;
    if (Array.isArray(v.relations)) {
      const relations = v.relations.flatMap((r) =>
        r &&
        typeof r === 'object' &&
        typeof (r as { kind?: unknown }).kind === 'string' &&
        typeof (r as { id?: unknown }).id === 'string'
          ? [{ kind: (r as { kind: string }).kind, id: (r as { id: string }).id }]
          : [],
      );
      if (relations.length > 0) out.relations = relations;
    }
    return out;
  }
  return null;
}

/**
 * Reads `category` from a payload as a non-empty string, or `null` when
 * absent/malformed/empty (639-incident-classification, the M4 fold guard).
 *
 * Deliberately stricter than {@link readString}: an empty string is a real,
 * distinct failure mode here specifically (a member session appending
 * `{category: ''}`, which the append boundary does not reject — see
 * `dto/incidents.ts`'s `CategoryChangedPayloadSchema` doc comment), and
 * folding it in would set `category = ''` while still being "truthy enough"
 * to look set — worse than `null`, since every consumer already checks for
 * `null` but not for an empty string. Treating it the same as "absent" keeps
 * the published invariant ("`categoryConfirmed` is always `false` when
 * `category` is `null`") true by construction rather than by convention.
 */
function readCategory(payload: Record<string, unknown>, key: string): string | null {
  const value = readString(payload, key);
  return value && value.length > 0 ? value : null;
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
    // 2026-09-28 (room copy and declare), PR review: folded from EVERY
    // `incident.opened`, deliberately, not only the seq-0 one. Every one in
    // the stream is written either by the server when it creates the
    // incident or by a signed-in person: the type is human-only, so an
    // edge/guest (agent) principal gets a 403, and the acting member's name
    // is stamped server-side. A later one is therefore a person re-titling
    // the room, which is theirs to do; the room just never shows it as the
    // declaration (`isDeclarationRow` requires seq 0). Folding only the first
    // would also silently blank the title of every incident titled the older
    // way (create, then a titled `incident.opened` at seq 1) on its next refold.
    case 'incident.opened':
      return {
        ...state,
        title: readString(event.payload, 'title') ?? state.title,
        status: readString(event.payload, 'status') ?? 'open',
        severity: readString(event.payload, 'severity') ?? state.severity,
        number: readInt(event.payload, 'number') ?? state.number,
        description: readString(event.payload, 'description') ?? state.description,
      };
    // 2026-09-28 (room copy and declare): the trigger's proposal, folded into
    // its OWN field and never into `severity` (see the comment below). Only
    // Landfall writes it (`SERVER_ONLY_EVENT_TYPES`, refused on the public
    // append route), right after the `incident.triggered` whose `source` the
    // room header uses to say where the proposal came from.
    case 'severity.proposed':
      return {
        ...state,
        proposedSeverity: readString(event.payload, 'severity') ?? state.proposedSeverity,
        proposedSeverityBasis: readString(event.payload, 'basis') ?? state.proposedSeverityBasis,
      };
    // Feature 040 (T006a) — a strictly ADDITIVE repair of a latent feature-002
    // defect that feature 040 surfaces rather than causes.
    //
    // `title`/`status` were folded ONLY from `incident.opened` — but the trigger
    // gateway (feature 002, `TriggersService.ingest`) never appends that event.
    // It creates the incident and goes straight to `incident.triggered` (seq 0)
    // + `severity.proposed` (seq 1). Consequence: EVERY trigger-created incident
    // projected — and therefore persisted into the denormalized read-model by
    // `refreshReadModel()` — `title = null, status = null`.
    //
    // Additive because both fields are `null` today for exactly these incidents:
    // nothing that currently has a value loses or changes one. `incident.opened`
    // and `status.changed` are folded the same way as before and still override,
    // because ordering is by `seq` and this only fills what was empty.
    //
    // DELIBERATELY NOT DONE HERE: folding `severity.proposed` into `severity`. A
    // proposal is not a decision (Principle V) — the proposed severity is already
    // on the timeline where a responder can see it AS a proposal. Promoting it to
    // the read model would silently turn an agent's suggestion into the
    // incident's severity of record. That is a feature-002 question, not this one.
    case 'incident.triggered':
      return {
        ...state,
        title: readString(event.payload, 'title') ?? state.title,
        status: state.status ?? 'open',
        // The incident tile feature: same additive shape as the repair above —
        // these three are `null` today for every already-projected incident,
        // so backfilling them here changes nothing that currently has a value.
        alertSource: readString(event.payload, 'source') ?? state.alertSource,
        alertContext: readString(event.payload, 'rawSummary') ?? state.alertContext,
        alertEntity: readEntity(event.payload, 'entity') ?? state.alertEntity,
        // specs/20261002-124029-practice-rooms: a Demo sandbox room's alert carries
        // `synthetic: true`, so the projection (and the list fold) says "demo" from
        // the room's first event, in step with `isSyntheticIncident`. A real alert
        // carries no such field and changes nothing.
        synthetic: readBoolean(event.payload, 'synthetic') === true ? true : state.synthetic,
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
    // Feature 040 — mirrors `demo.marked` above exactly. Appended ONCE, right
    // after the incident is created, by the verified SNS ingest path.
    case 'selfmon.marked':
      return {
        ...state,
        selfMonitoring:
          readBoolean(event.payload, 'selfMonitoring') ?? state.selfMonitoring,
        alarmKey: readString(event.payload, 'alarmKey') ?? state.alarmKey,
      };
    // Story #192, task #235 — same shape as the two markers above, appended
    // once right after the incident is seeded, by the join-before-create
    // resolver. Never appended anywhere else: the trigger gateway does not know
    // this feature exists, exactly as it does not know about the guided demo.
    case 'edge.provisional':
      return {
        ...state,
        provisional:
          readBoolean(event.payload, 'provisional') ?? state.provisional,
        provisionalUntil:
          readString(event.payload, 'provisionalUntil') ?? state.provisionalUntil,
      };
    // Feature 20260818 (incident-lifecycle-workflows) — same simple-override shape as
    // `severity.changed`. A malformed/missing `stage` payload leaves the prior value, never
    // resets to null (the stream may carry a `stage.changed` written by older code with a
    // superset of stages this reducer doesn't recognize yet — forward-compatible by construction,
    // same as every other case in this switch).
    case 'stage.changed':
      return {
        ...state,
        stage: (readString(event.payload, 'stage') as LifecycleStage | null) ?? state.stage,
      };
    // 639-incident-classification (research.md Decision 2): an ASYMMETRIC
    // fold, deliberately not a simple last-write-wins override like
    // `severity.changed`/`stage.changed` above. A suggestion must never
    // silently overwrite a human's prior decision — once `categoryConfirmed`
    // is true, further `category.suggested` events are no-ops for `category`
    // (e.g. a repeat/retriggered signal after a human already corrected the
    // classification). A malformed/empty payload also leaves `category`
    // unchanged, same as every other case in this switch.
    case 'category.suggested':
      return state.categoryConfirmed
        ? state
        : { ...state, category: readCategory(event.payload, 'category') ?? state.category };
    // A human decision always wins, unconditionally — but ONLY when the
    // payload actually carries a usable value (M4: a member session can
    // append `{category: ''}` or omit the field entirely, since the append
    // boundary does not payload-validate this type — see
    // `CategoryChangedPayloadSchema`'s doc comment). Without this guard a
    // malformed `category.changed` would flip `categoryConfirmed` to `true`
    // while `category` stayed `null`, breaking the published read contract's
    // "`categoryConfirmed` is always `false` when `category` is `null`"
    // invariant. A malformed decision is therefore a no-op, exactly like a
    // malformed suggestion — it never partially applies.
    case 'category.changed': {
      const next = readCategory(event.payload, 'category');
      if (next === null) return state;
      return { ...state, category: next, categoryConfirmed: true };
    }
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

/**
 * The incident-tile fields the org dashboard renders per list row: the
 * self-monitoring badge plus the alert source/context/entity line.
 *
 * Exists because the dashboard used to issue one `GET .../incidents/:id/state`
 * per visible row to obtain exactly these four fields — 50 concurrent requests
 * per page load, enough on its own to trip the deployed per-IP edge rate limit
 * (60 req/10s) and surface in the browser as spurious CORS/429 failures.
 * `listIncidents` now folds them server-side from the page's marker events in
 * one query and carries them on the list response instead.
 */
export type IncidentTileFields = Pick<
  IncidentState,
  'selfMonitoring' | 'alertSource' | 'alertContext' | 'alertEntity' | 'synthetic'
>;

/**
 * The only event types that can set an {@link IncidentTileFields} field — each
 * appended at most once, at creation time (`incident.triggered` by the trigger
 * gateway at seq 0; `selfmon.marked` right after the verified SNS ingest path
 * creates the incident; `demo.marked` right after a demo path does). Restricting the list read to these types keeps the
 * batch query a few rows per incident instead of a timeline replay.
 */
export const TILE_MARKER_EVENT_TYPES: readonly string[] = [
  'incident.triggered',
  'selfmon.marked',
  // specs/20261002-124029-practice-rooms: a demo room's list item carries
  // `synthetic: true`, which the web shows as a Demo pill. Appended once, right
  // after the incident is created, like the two above.
  'demo.marked',
];

/**
 * Folds the tile fields from an incident's marker events (`seq` ascending) —
 * the same `applyEvent` reducer the full state projection uses, so the list
 * can never disagree with `GET .../state` about these fields.
 */
export function foldTileFields(events: ProjectableEvent[]): IncidentTileFields {
  const { selfMonitoring, alertSource, alertContext, alertEntity, synthetic } = projectState(events);
  return { selfMonitoring, alertSource, alertContext, alertEntity, synthetic };
}

// ── Demo markers ─────────────────────────────────────────────────────────────
//
// Two features mark an incident with `demo.marked { synthetic: true }`, and every
// reader that only wants to know "is this a real incident?" treats them alike
// (metrics, analytics, the resolved email, comms egress, similar incidents):
//
//   - feature 036's first-run GUIDED demo: `{ synthetic, scenario }`. One per
//     organization, gated behind a dual-connection wizard, archived when its
//     suggested fix is recorded as applied.
//   - the Demo sandbox (specs/20261002-124029-practice-rooms): `{ synthetic,
//     scenario, practice: { runId } }`. A room a team plays a catalog scenario in.
//
// The three readers that implement the GUIDED demo's own behaviour (the manual
// investigation gate, the auto-archive, the wizard's `GET /demo`) must not treat a
// Demo sandbox room as one, which is what the two narrower predicates are for.
// `demo.marked` is server-only (`SERVER_ONLY_EVENT_TYPES`): no client can post one.

/** The minimum of a timeline event these predicates read. */
export interface MarkerEvent {
  type?: string | null;
  payload?: unknown;
}

function markerPayload(event: MarkerEvent): Record<string, unknown> | null {
  if (event.type !== 'demo.marked') return null;
  const payload = event.payload;
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
}

/** The Demo sandbox run a `demo.marked` event names, or `null` when it names none. */
export function practiceRunIdOf(event: MarkerEvent): string | null {
  const practice = markerPayload(event)?.['practice'];
  if (!practice || typeof practice !== 'object' || Array.isArray(practice)) return null;
  const runId = (practice as Record<string, unknown>)['runId'];
  return typeof runId === 'string' && runId.length > 0 ? runId : null;
}

/** A `demo.marked` event written by the Demo sandbox (it names its run). */
export function isPracticeMarker(event: MarkerEvent): boolean {
  return practiceRunIdOf(event) !== null;
}

/** A `demo.marked` event written by the first-run guided demo: any that names no Demo sandbox run. */
export function isGuidedDemoMarker(event: MarkerEvent): boolean {
  return markerPayload(event) !== null && practiceRunIdOf(event) === null;
}

/**
 * Whether a timeline belongs to an incident that never really happened: either
 * kind of demo. The ONE predicate, shared with the metrics library
 * (`isSyntheticIncident` in `@landfall/org-metrics`), so the egress gates, the
 * list fold, metrics, analytics and every reactor agree. It accepts
 * `demo.marked { synthetic: true }` (the marker of record) and `synthetic: true`
 * on the seq-0 `incident.triggered` (a Demo sandbox room is a demo from its first
 * event). Both types are server-only, so neither can be forged.
 */
export function isSyntheticTimeline(events: readonly MarkerEvent[]): boolean {
  return isSyntheticIncident(events);
}

/**
 * Which of these incidents are synthetic, from ONE bounded read of their marker
 * events. For a reader that holds incident ids and no timelines (a list, a
 * reactor). `tx` must be a tenant-set transaction (`withTenant`).
 */
export async function syntheticIncidentIds(
  tx: {
    timelineEvent: {
      findMany(args: {
        where: { tenantId: string; incidentId: { in: string[] }; type: { in: string[] } };
        select: { incidentId: true; type: true; payload: true };
      }): Promise<Array<{ incidentId: string; type: string; payload: unknown }>>;
    };
  },
  tenantId: string,
  incidentIds: readonly string[],
): Promise<Set<string>> {
  if (incidentIds.length === 0) return new Set();
  const markers = await tx.timelineEvent.findMany({
    where: { tenantId, incidentId: { in: [...incidentIds] }, type: { in: [...SYNTHETIC_MARKER_EVENT_TYPES] } },
    select: { incidentId: true, type: true, payload: true },
  });
  return new Set(markers.filter((m) => isSyntheticIncident([m])).map((m) => m.incidentId));
}

/**
 * The terminal lifecycle statuses — an incident carrying one of these is over.
 *
 * Lower-cased for comparison. This is the SAME set the on-call surfaces
 * (`OnCallService.isOpen` / `ChannelMirrorService.isOpen`) have been comparing
 * against since feature 028; naming it here gives the platform one place that
 * says what "open" means instead of a copy per caller.
 *
 * `archived` is deliberately NOT terminal here: it is a shelving action, and the
 * one place that cares (feature 036's guided-demo sweep) tests for it directly
 * rather than through this predicate.
 */
export const TERMINAL_INCIDENT_STATUSES: readonly string[] = ['resolved', 'closed'];

/**
 * Is an incident with this projected `status` still open?
 *
 * `null`/absent reads as OPEN, matching the projection itself: the trigger
 * gateway opens an incident without a `status.changed`, so "no status yet" means
 * "nothing has ended it" — never "unknown, assume closed". Callers that need the
 * status pass `projectState(...).status` straight in; there is no second notion
 * of open to keep in sync.
 */
export function isOpenStatus(status: string | null | undefined): boolean {
  return !TERMINAL_INCIDENT_STATUSES.includes((status ?? 'open').toLowerCase());
}
