import { z } from 'zod';
import { ActorTypeSchema } from '../events';

/** Create an incident (empty ordered timeline). */
export const IncidentSchema = z.object({
  id: z.string().uuid().optional(),
  createdAt: z.string().datetime().optional(),
});
export type Incident = z.infer<typeof IncidentSchema>;

/**
 * The four severities a person can declare an incident at or set it to, most
 * severe first. The same vocabulary the manual trigger (`ManualTriggerSchema`)
 * and every trigger's `severity.proposed` already speak.
 */
export const INCIDENT_SEVERITIES = ['sev1', 'sev2', 'sev3', 'sev4'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export function isIncidentSeverity(value: unknown): value is IncidentSeverity {
  return typeof value === 'string' && (INCIDENT_SEVERITIES as readonly string[]).includes(value);
}

export const INCIDENT_TITLE_MAX = 200;
export const INCIDENT_DESCRIPTION_MAX = 2000;

/**
 * 2026-09-28 (room copy and declare): the body of `POST /o/:slug/incidents`.
 * Every field is optional so an empty body still creates an untitled incident
 * exactly as before (the web used to send none, and other callers still may).
 * What a person enters here rides the incident's own `incident.opened` event
 * at seq 0, which the projection already folds `title`/`severity` from, so a
 * declared incident is an ordinary hand-declared incident with a name, not a
 * new kind of incident. Unknown keys are stripped, not rejected.
 */
export const CreateIncidentSchema = z.preprocess(
  (value) => (value === undefined || value === null ? {} : value),
  z.object({
    title: z.string().trim().min(1).max(INCIDENT_TITLE_MAX).optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    description: z.string().trim().max(INCIDENT_DESCRIPTION_MAX).optional(),
  }),
);
export type CreateIncident = z.infer<typeof CreateIncidentSchema>;

/**
 * `severity.changed` payload: a person setting the incident's severity of
 * record (accepting a proposed severity is the same event). `previous` is the
 * value immediately before, or `null` when there was none. The server stamps
 * the acting member's `displayName` (it is a human-only type).
 */
export const SeverityChangedPayloadSchema = z.object({
  severity: z.enum(INCIDENT_SEVERITIES),
  previous: z.string().nullable().optional(),
});
export type SeverityChangedPayload = z.infer<typeof SeverityChangedPayloadSchema>;

/** Append an event (optimistic concurrency via expectedSeq; append-only, FR-018). */
export const AppendEventSchema = z.object({
  type: z.string(),
  /** Next expected seq for optimistic concurrency (FR-018). */
  expectedSeq: z.number().int(),
  payload: z.record(z.string(), z.unknown()),
});
export type AppendEvent = z.infer<typeof AppendEventSchema>;

/**
 * Feature 20260817-095429 (war-room review fixes): timeline event types only a
 * HUMAN member session may append. Resolution, pinning a teammate's widget to
 * the shared canvas, and recording that a proposal was applied outside the
 * room are human decisions (Constitution Principle V); the server refuses them
 * from an edge/guest-scoped principal and stamps the acting member's display
 * name onto them (same as `chat.message`, #1305) so the room can name who acted.
 */
export const HUMAN_ONLY_EVENT_TYPES = [
  'status.changed',
  'widget.pinned',
  'widget.unpinned',
  'remediation.applied-externally',
  // Feature 20260818 (incident-lifecycle-workflows): advancing an incident's
  // lifecycle stage is a human decision, same class as resolving/reopening it —
  // an edge/guest-scoped principal does not get to decide the room has
  // converged or reached mitigation on its own.
  'stage.changed',
  // 639-incident-classification (research.md Decision 6): confirming or
  // overriding an incident's classification is a human decision, same class
  // as the others above — an edge/guest-scoped principal does not get to
  // decide the incident's "color" on its own.
  'category.changed',
  // specs/20260921-101054-war-room-chat-context (T002): attaching or detaching
  // room context, steering a run, toggling whether Beacon listens, reacting to
  // a message, deciding a memory proposal, judging a related-incident
  // suggestion and confirming a service↔repo mapping are all human decisions
  // about the room — an edge/guest-scoped principal does not make them, and
  // each carries the acting member's `displayName` stamped at append time.
  // Payload schemas: `./room-events.ts`.
  'context.attached',
  'context.detached',
  'steer.recorded',
  'beacon.listening.changed',
  'chat.reaction',
  'memory.proposal.decided',
  'related.judged',
  'repo.mapping.confirmed',
  // specs/20260921-190000-shared-canvas-wall: a shared arrangement of the widget
  // wall is a human decision about the room, the same class as everything above
  // it — an edge/guest-scoped principal does not get to rearrange what every
  // responder sees. Payload schema: `./canvas-layout-event.ts`, kept in its own
  // registry rather than `room-events.ts`'s (that one is closed to a different,
  // already-shipped feature's own twelve types).
  'canvas.layout.saved',
  // 2026-09-28 (room copy and declare): the incident's severity of record is a
  // human decision, the same class as its status and stage. A trigger only
  // PROPOSES a severity (`severity.proposed`, never folded into `severity`);
  // a person accepting or changing it is this event, which also carries the
  // member's `displayName` so the room can say who set it.
  'severity.changed',
  // 2026-09-28 (room copy and declare), PR review: declaring an incident is a
  // person's act. `incident.opened` carries the title and the severity of
  // record the projection folds, and the room renders its seq-0 row as
  // "<name> declared this incident". Left open, an agent could append one
  // through the generic route and set the severity of record (which the
  // header then calls "set by a person") under whatever `displayName` it
  // typed. Human-only closes both: an edge/guest principal gets the 403, and
  // the server stamps the acting member's own `displayName`, overwriting any
  // the client sent. The server's own declaration at create time is written
  // in-process (`IncidentsService.create`), not through this route.
  'incident.opened',
  // specs/20261003-020000-k8s-cluster-agent (S9): taking a Kubernetes cluster out
  // of the investigation is the people's call. Appended only through
  // POST .../clusters/:connectionId/uninvolve (the generic route refuses it, like
  // context.attached), with the member's display name stamped. Payload schema:
  // `./cluster-events.ts`.
  'cluster.uninvolved',
] as const;
export type HumanOnlyEventType = (typeof HUMAN_ONLY_EVENT_TYPES)[number];
export function isHumanOnlyEventType(type: string): type is HumanOnlyEventType {
  return (HUMAN_ONLY_EVENT_TYPES as readonly string[]).includes(type);
}

/**
 * 2026-09-28 (room copy and declare), PR review: timeline event types only
 * Landfall itself writes, in-process: what an alert said when it opened an
 * incident, and (since the Demo sandbox) the markers that say what kind of
 * incident a room is. The
 * trigger gateway, self-monitoring and the local-investigation resolver
 * append `incident.triggered` (the alert: its source, title and entity) and
 * `severity.proposed` (the severity that alert proposes) through
 * `appendSystemEvent`, never through `POST /o/:slug/incidents/:id/events`.
 *
 * Refused on that public route for EVERY principal. The room header words a
 * proposal by the source of the alert that opened the room ("Proposed SEV2 by
 * the Datadog alert that opened this room"), which is only true if no client
 * can post a proposal, or an alert, of its own. An agent that thinks the
 * severity is wrong says so in the room; a person sets it (`severity.changed`).
 */
export const SERVER_ONLY_EVENT_TYPES = [
  'incident.triggered',
  'severity.proposed',
  // specs/20261002-124029-practice-rooms (Demo sandbox, FR-029): the two MARKERS.
  // `demo.marked { synthetic }` is what makes an incident count in no statistic,
  // send nothing outside the product and stay out of similar-incident
  // suggestions; `selfmon.marked` says an incident is about Landfall's own
  // infrastructure. Both are appended in-process by the product (the demo
  // paths, the verified SNS ingest), right after it creates the incident. Left
  // open, any member or agent could mark a real incident as a demo, which would
  // silence its resolved notice and its stakeholder updates and drop it from the
  // organization's numbers, or mark one as self-monitoring. Only the product
  // itself may mark a room.
  'demo.marked',
  'selfmon.marked',
  // specs/20261002-second-brain-learning-cycle: what the organization memory
  // learned from one close of the incident. The learning pass appends it
  // in-process, once per close; the room renders it as an informational card
  // that links to beliefs. A client that could post one could point that card
  // at lessons nobody learned, so it is refused on the public route.
  'memory.learned',
  // specs/20261003-020000-k8s-cluster-agent (S9): a Kubernetes cluster is part of
  // this investigation, and from then on (until `cluster.uninvolved` or the
  // incident resolving) its agent can be queried for this incident. Landfall
  // appends it in-process: a person adding the cluster, and in milestone 2 an
  // offered hint the server matched. A client that could post one could make any
  // cluster queryable in any room, so it is refused on the public route.
  'cluster.involved',
  // specs/20261017-103618-handoff-brief: the record that a catch-up brief was
  // sent (or deliberately not sent) to a responder, the room or the mirrored
  // channel. It is the at-most-once evidence for the automatic sends and the
  // body of the room's "Resolved" card, so only Landfall may write one.
  'catchup.sent',
  // specs/20261017-business-process-impact: a member's report that one business process is
  // affected in this incident. It is the evidence behind the `observed` label and the only
  // thing that can put a process name into the forwardable stakeholder paragraph, so the
  // reporter is stamped by the server from the session, never taken from a client payload.
  // Only the validated report endpoint appends it.
  'process.impact_reported',
  // specs/20261017-business-impact-v2 slice 2: a bound SLO was seen burning fast during this incident. Appended
  // only by BusinessImpactService from the SLO evaluator; a client could otherwise fake evidence of business harm.
  'process.slo_burn_observed',
  // specs/20261017-120818-jira-follow-ups: follow-ups. Written only by
  // FollowUpsService, behind its own validated routes (the human ones with the
  // member's display name the service resolved, the status read-back by the
  // sweep). Left open, a client could link a follow-up to any issue or mark it
  // closed in Jira.
  'followup.created',
  'followup.updated',
  'followup.candidate.dismissed',
  'followup.linked',
  'followup.external_status',
  'followup.external_unavailable',
  // specs/20261017-oncall-routing-autopage (review 16): one routing decision per
  // incident, appended only by the AutoPageService. It is what the room's
  // "Paged automatically by rule ..." line and the routed escalation chain read,
  // so a client that could post one could steer who is paged next.
  'oncall.routing.decided',
] as const;
export type ServerOnlyEventType = (typeof SERVER_ONLY_EVENT_TYPES)[number];
export function isServerOnlyEventType(type: string): type is ServerOnlyEventType {
  return (SERVER_ONLY_EVENT_TYPES as readonly string[]).includes(type);
}

/**
 * PR review (specs/20260921-101054-war-room-chat-context): the mirror image
 * of {@link HUMAN_ONLY_EVENT_TYPES} — timeline event types only an AGENT
 * narrates, refused from a plain member session so a member cannot post a
 * fabricated `agent.step` row indistinguishable from Beacon's own narration.
 * An edge/guest-scoped principal (an agent, or a guest session the server
 * cannot distinguish from one — `incidents.controller.ts`'s `visibleTo`
 * header) is NOT refused: that is the one principal shape a real agent
 * process reaches this route as. `agent.run.started`/`agent.finding` are
 * appended only from trusted in-process services
 * (`diagnosis.service.ts`/`chat-reaction.service.ts`), never through this
 * public route, so they are not listed here.
 */
export const AGENT_ONLY_EVENT_TYPES = ['agent.step'] as const;
export type AgentOnlyEventType = (typeof AGENT_ONLY_EVENT_TYPES)[number];
export function isAgentOnlyEventType(type: string): type is AgentOnlyEventType {
  return (AGENT_ONLY_EVENT_TYPES as readonly string[]).includes(type);
}

export const TimelineEventSchema = z.object({
  id: z.string().uuid().optional(),
  incidentId: z.string().uuid().optional(),
  seq: z.number().int().optional(),
  type: z.string().optional(),
  actorType: ActorTypeSchema.optional(),
  actorId: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  occurredAt: z.string().datetime().optional(),
});
export type TimelineEvent = z.infer<typeof TimelineEventSchema>;

/** Projection of the event stream (current, or as-of throughSeq). */
export const IncidentStateSchema = z.object({
  incidentId: z.string().uuid().optional(),
  throughSeq: z.number().int().optional(),
  state: z.record(z.string(), z.unknown()).optional(),
});
export type IncidentState = z.infer<typeof IncidentStateSchema>;

/**
 * specs/20261018-ui-overhaul (research R8, senior review finding 4): the ONE
 * list of statuses that mean an incident has ended. The org-metrics resolved
 * set (`libs/org-metrics` `DEFAULT_RESOLVED_STATUSES`) plus `archived`, which
 * is exactly the room clock's set (`libs/warroom-ui/src/lib/incidentEnd.ts`).
 * The incident list's Closed view, Home's open count and the clock all use it,
 * so they cannot disagree. Compare lower-cased: `status` is a free string
 * written verbatim from `status.changed`. Not the server's
 * `TERMINAL_INCIDENT_STATUSES` (resolved, closed), which answers a narrower
 * on-call question and deliberately leaves `archived` out.
 */
export const ENDED_INCIDENT_STATUSES = ['resolved', 'closed', 'mitigated', 'recovered', 'done', 'archived'] as const;

/** Has an incident with this projected status ended? Null or absent is open. */
export function isEndedIncidentStatus(status: string | null | undefined): boolean {
  return status != null && (ENDED_INCIDENT_STATUSES as readonly string[]).includes(status.toLowerCase());
}

/**
 * Query params for `GET /o/:slug/incidents` (feature 047, GitHub issue #122).
 * `limit` defaults to 50 and must be an integer in [1, 200] — out of range or
 * non-integer is a 400, never a silently substituted size (FR-020); there is
 * deliberately no value that returns the whole table. `cursor` is opaque
 * (see incident-cursor.ts) and validated for shape only here — decoding
 * happens in the controller so a bad cursor's specific reason stays there.
 */
export const ListIncidentsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().min(1).optional(),
  /**
   * specs/20261018-ui-overhaul (research R8): the incident list's Open / Closed
   * / All view. `closed` = a status in {@link ENDED_INCIDENT_STATUSES}
   * (case-insensitive), `open` = no status or any other. Absent = all, as before.
   */
  status: z.enum(['open', 'closed', 'all']).optional(),
  /**
   * Title contains (case-insensitive), or the incident number when all digits.
   * Empty or whitespace-only means no search, not a 400.
   */
  q: z.string().trim().max(120).optional().transform((s) => s || undefined),
});
export type ListIncidentsQuery = z.infer<typeof ListIncidentsQuerySchema>;

/**
 * Query params for `GET /o/:slug/incidents/:id/events`
 * (specs/20260921-101054-war-room-chat-context, T011 / research R6).
 *
 * `throughSeq`, `sinceSeq` and `agentInstanceId` predate this feature and keep
 * their lenient parsing in the controller (a malformed `throughSeq` is ignored,
 * not a 400 — the edge bridge's durable cursor relies on that). The two NEW
 * params are strict: `limit` is an integer in [1, 500], `beforeSeq` a
 * non-negative integer, and either being malformed is a 400. When `limit` is
 * given the route returns the NEWEST `limit` visible rows with
 * `seq < beforeSeq` (all of them when `beforeSeq` is absent), still in
 * ascending seq order; without `limit`, `beforeSeq` alone still caps the
 * window. Both are applied AFTER the principal-keyed context filter and after
 * the `sinceSeq` slice, so an edge principal's filter still folds over the
 * whole timeline. Response shape is unchanged: a bare `TimelineEvent[]`.
 */
export const TimelineQuerySchema = z.object({
  throughSeq: z.string().optional(),
  sinceSeq: z.string().optional(),
  agentInstanceId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  beforeSeq: z.coerce.number().int().min(0).optional(),
});
export type TimelineQuery = z.infer<typeof TimelineQuerySchema>;

/**
 * `category.changed` payload — a human's confirm-or-override decision
 * (639-incident-classification, FR-006/FR-007).
 *
 * Like `AppendEventSchema.payload` itself (line 16 above), this is
 * documentation of the intended shape, not a schema actually invoked at the
 * append boundary today — `POST .../:id/events` validates only the envelope
 * (`type`/`expectedSeq`/`payload: unknown`), the same as every other
 * human-only event type (`status.changed`'s `status` isn't payload-validated
 * either). `category`/`previousCategory` are therefore `z.string()`, not
 * `IncidentCategorySchema` — an unrecognized value must reach the fold and
 * be handled defensively there (`applyEvent`'s `category.changed` case),
 * exactly the same posture `severity.changed` already has. See the published
 * read contract's §4 for what this means for a caller: nothing stops a
 * member session from appending a category value outside
 * `INCIDENT_CATEGORIES` today, and the fold's own guard (never confirm on an
 * empty/missing value) is what keeps `categoryConfirmed` accurate regardless.
 */
export const CategoryChangedPayloadSchema = z.object({
  category: z.string(),
  /** The value immediately before this change (may equal `category` if the
   *  human confirmed the suggestion as-is — confirming and overriding are
   *  the SAME event, see spec.md Clarifications). `null` if there was no
   *  prior suggestion (an unclassified incident being classified for the
   *  first time). */
  previousCategory: z.string().nullable(),
});
export type CategoryChangedPayload = z.infer<typeof CategoryChangedPayloadSchema>;
