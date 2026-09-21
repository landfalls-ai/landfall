// events.ts — builders that turn an edge action into a { type, payload } ready to
// append to the incident timeline. The actor-model fields (humanActorId +
// agentInstanceId) are stamped on every payload for attribution. Callers pass
// humanActorId from the VERIFIED SESSION — never from client input (INV-1).

import { EntityRefSchema } from '@landfall/contracts';
import {
  EDGE_EVENT_TYPES,
  EDGE_WIDGET_TYPES,
  type ActorRef,
  type ContributionKind,
  type EdgeWidgetType,
} from './types';

export interface BuiltEdgeEvent {
  type: string;
  payload: Record<string, unknown>;
}

/**
 * `publishedVia` distinguishes an item the responder published DIRECTLY from
 * one their background bridge published on their behalf (war-room bridge
 * feature, FR-004/SC-003).
 *
 * Deliberately NOT called `provenance`: that key already means
 * `ProvenanceRef[]` in the vetting domain (evidence references — sourceType /
 * sourceSeq / quote). A string there would be a second meaning for one key,
 * inert today only because readers guard with `Array.isArray`, and a bug
 * waiting for whoever removes that guard.
 *
 * Closed to two values. Anything else becomes undefined rather than being
 * echoed back: this rides the same event payloads the room renders, so an
 * arbitrary client string has no business reaching a reader.
 */
function sanitizePublishedVia(v: unknown): 'bridge' | 'direct' | undefined {
  return v === 'bridge' || v === 'direct' ? v : undefined;
}

function base(actor: ActorRef, at: string): Record<string, unknown> {
  // feature 024: stamp the resolved human name + kind so every reader (presence,
  // chat, CLI, postmortem) shows a name — never the raw humanActorId/UUID.
  return {
    humanActorId: actor.humanActorId,
    agentInstanceId: actor.agentInstanceId,
    edgeAgentLabel: actor.edgeAgentLabel,
    displayName: actor.displayName,
    kind: actor.kind,
    at,
  };
}

export function joinedEvent(actor: ActorRef, at: string): BuiltEdgeEvent {
  return { type: EDGE_EVENT_TYPES.joined, payload: base(actor, at) };
}

export function heartbeatEvent(actor: ActorRef, at: string, doing?: string): BuiltEdgeEvent {
  return { type: EDGE_EVENT_TYPES.heartbeat, payload: { ...base(actor, at), doing: doing ?? '' } };
}

export function leftEvent(actor: ActorRef, at: string): BuiltEdgeEvent {
  return { type: EDGE_EVENT_TYPES.left, payload: base(actor, at) };
}

/**
 * Build a consolidated contribution. An `action` contribution is ALWAYS stored as
 * a propose-only, approval-gated proposal — any `execute`/effect field in the raw
 * body is dropped here so no execution can be smuggled through (INV-4, Constitution V).
 */
export function contributionEvent(
  actor: ActorRef,
  at: string,
  kind: ContributionKind,
  body: Record<string, unknown>,
): BuiltEdgeEvent {
  const payload = { ...base(actor, at) };
  switch (kind) {
    case 'finding':
      // Feature 20260818: `codeRef` (a GitHub commit/PR/file/line reference)
      // passes through when the caller supplies one, same additive-and-
      // optional shape as `libs/contracts/src/dto/agent.ts`'s
      // `AgentFindingPayloadSchema` — this is the edge-bridge's own writer
      // for the identical `edge.finding` event type, and needed the same
      // explicit pass-through (this switch whitelists fields deliberately;
      // it does not spread `body`, so an unlisted field is silently dropped).
      // Feature 20260818-202035 (US4, T027): `snippet` passes through the
      // same way, alongside `codeRef` — a joined edge agent already has the
      // file open locally when it builds a `codeRef`, so it can supply the
      // snippet text directly rather than the server re-fetching it from
      // GitHub. Optional: a codeRef with no snippet still lands as a normal
      // finding, just without a codeFinding widget (core-api's edge.service.ts).
      // Feature 20260920-132909 (US1): `sourceQueryFailed` is this agent's OWN
      // self-report that the tool call behind this finding failed (a
      // LocalStack Pro-gate error, a malformed response, ...) — the same
      // trust level already given to `confidence` above, never independently
      // verified. Surfaced on the wire as `toolError`, the identical field
      // name Beacon's own `agent.hypothesis.raised` uses, so
      // `AdmissionService.stage()`'s taint lookup is producer-agnostic.
      return { type: EDGE_EVENT_TYPES.finding, payload: { ...payload, text: String(body.text ?? ''), resource: body.resource, provenance: body.provenance, publishedVia: sanitizePublishedVia(body.publishedVia), codeRef: body.codeRef, snippet: body.snippet, confidence: sanitizeConfidence(body.confidence), ...(body.sourceQueryFailed === true ? { toolError: true } : {}) } };
    case 'note':
      // Same event type as a finding (readers unchanged) plus the note marker.
      // Deliberately NOT `payload.kind`, which base() already uses for the
      // participant kind (member/guest/agent).
      return { type: EDGE_EVENT_TYPES.finding, payload: { ...payload, text: String(body.text ?? ''), resource: body.resource, provenance: body.provenance, publishedVia: sanitizePublishedVia(body.publishedVia), codeRef: body.codeRef, snippet: body.snippet, confidence: sanitizeConfidence(body.confidence), contributionKind: 'note', ...(body.sourceQueryFailed === true ? { toolError: true } : {}) } };
    case 'query':
      return { type: EDGE_EVENT_TYPES.query, payload: { ...payload, source: body.source, operation: body.operation, resource: body.resource, ...(body.sourceQueryFailed === true ? { toolError: true } : {}) } };
    case 'hypothesis':
      return { type: EDGE_EVENT_TYPES.hypothesis, payload: { ...payload, statement: String(body.statement ?? ''), confidence: body.confidence, ...(body.sourceQueryFailed === true ? { toolError: true } : {}) } };
    case 'action':
      // propose-only: keep description + dry-run preview; DROP any execution field.
      // `needsApproval` stays on the wire for older readers; since suggest-only
      // remediation (20260903-223324) it means "a human decides whether to apply
      // this outside Landfall" — Landfall itself approves nothing.
      return { type: EDGE_EVENT_TYPES.actionProposed, payload: { ...payload, description: String(body.description ?? ''), dryRunPreview: String(body.dryRunPreview ?? ''), needsApproval: true } };
    case 'widget':
      // A sub-investigation dashboard widget (feature 022). DATA-ONLY and closed:
      // an allowlisted widgetType, a display title, and a plain JSON `data` object
      // rendered as escaped text client-side. Any code/descriptor/extra field in
      // the raw body is dropped here — edge widgets can never execute anything.
      return {
        type: EDGE_EVENT_TYPES.widget,
        payload: {
          ...payload,
          widgetType: sanitizeWidgetType(body.widgetType),
          title: String(body.title ?? 'Untitled widget'),
          data: demoteContributorTrust(sanitizeWidgetType(body.widgetType), isPlainObject(body.data) ? body.data : {}),
          // Explicitly allowlisted, like widgetType and title above — NOT a
          // reopening of the closed payload. Without it FR-004 was
          // unsatisfiable for widgets specifically, while findings and notes
          // carried it: one of the four publishable kinds could never be
          // attributed. Found by the feature's senior design review.
          publishedVia: sanitizePublishedVia(body.publishedVia),
          // 20260904-130050: when the snapshot was taken (the card's "snapshot · HH:MM").
          ...(typeof body.capturedAt === 'string' ? { capturedAt: body.capturedAt } : {}),
          // 20260921-112107 (research R8): the resource this widget is about,
          // allowlisted like every field above and VALIDATED against the one
          // platform entity shape (`EntityRefSchema`, strict). Present only when
          // the body carried a valid one — a conditional spread, so a widget
          // without it keeps its exact key set (agent-no-widget-mutation.spec).
          ...sanitizeEntity(body.entity),
        },
      };
    case 'capture':
      // Landfall Edge (T068, FR-008/FR-011). ALLOW-LISTED like every case above
      // — this switch never spreads `body`, so a field the Edge daemon adds
      // without adding it here is dropped rather than reaching the timeline.
      //
      // ⚠️ `summary`, NOT `text`, AND THAT IS DELIBERATE. Reusing `text` would
      // make an automatically-captured step indistinguishable from something a
      // person wrote, on every surface that renders `p.text`. FR-011's point is
      // that capture is summarized machine output; naming the field for what it
      // is keeps that legible to a reader instead of relying on the event type
      // alone.
      //
      // `redacted`/`redactionCount` are carried because the redaction happened
      // on a machine the server cannot see, and `redact.go`'s earned rule is
      // that the responder is TOLD rather than silently rewritten. A count that
      // stopped at the daemon would make an over-aggressive redactor invisible
      // to everyone but the person it happened to.
      return {
        type: EDGE_EVENT_TYPES.captureSummarized,
        payload: {
          ...payload,
          captureId: String(body.captureId ?? ''),
          summary: String(body.summary ?? ''),
          // ⚠️ `captureKind`, NOT `kind`, and the rename happens on the WIRE
          // (`SpoolPublisher`) rather than here. Two different things are called
          // `kind` in this system — the CONTRIBUTION kind (`'capture'`, which
          // `EdgeController.contribute` destructures out of the body) and the
          // CAPTURE kind (`command`/`read`/`query`/…). Leaving both spelled
          // `kind` would have meant the controller ate one of them and the
          // timeline recorded `'capture'` as the sort of investigation step it
          // was, for every entry.
          captureKind: String(body.captureKind ?? 'other'),
          entityHints: Array.isArray(body.entityHints) ? body.entityHints : [],
          observedAt: String(body.observedAt ?? at),
          redacted: body.redacted === true,
          redactionCount: Number.isFinite(Number(body.redactionCount))
            ? Number(body.redactionCount)
            : 0,
        },
      };
  }
}

/**
 * FR-012: a deliberately-proposed finding carries HOW SURE the agent is.
 *
 * Closed to three values, exactly like `sanitizePublishedVia` above and for the
 * same reason: this rides an event payload the room renders, so an arbitrary
 * client string has no business reaching a reader. Anything else becomes
 * `undefined` — an absent confidence reads as "not stated", which is honest,
 * whereas echoing a made-up level would let a client assert certainty the
 * vocabulary does not define.
 *
 * A closed set rather than a number, because `libs/vetting` already speaks in
 * named levels and two agents' `0.7` do not mean the same thing.
 */
function sanitizeConfidence(v: unknown): 'low' | 'medium' | 'high' | undefined {
  return v === 'low' || v === 'medium' || v === 'high' ? v : undefined;
}

/** Feature 20260904-130050: exported so `EdgeService.contribute` can REFUSE an
 * unknown type (400 with the catalog list) before this event is ever built. */
export function isEdgeWidgetType(raw: unknown): raw is EdgeWidgetType {
  return (EDGE_WIDGET_TYPES as readonly string[]).includes(String(raw));
}

/**
 * A contributor cannot vouch for a dependency on Landfall's behalf.
 *
 * The `graph` type (20260921-140000) carries a `trust` on every node and edge so that a
 * link a model inferred from an uploaded document does not read, during an incident,
 * like one a person confirmed. `confirmed` specifically means "confirmed in this
 * organisation's architecture map", which is a claim only Landfall's own builder is in a
 * position to make.
 *
 * An edge widget is a data-only payload posted by a war-room member's local agent, and
 * the structural contract has no opinion about who may claim what. So a contributor's
 * asserted `confirmed` (or `established`) is demoted to `inferred` here: Landfall is
 * saying "somebody told us this", which is exactly what it knows. The renderer then
 * draws it dashed, like any other unconfirmed link.
 *
 * Raised by the automated review on PR #2266: a prompt-injected local agent could
 * otherwise plant a fabricated dependency that a teammate pins to the shared canvas,
 * indistinguishable from the architecture map's own confirmed edges.
 */
function demoteContributorTrust(widgetType: string, data: Record<string, unknown>): Record<string, unknown> {
  if (widgetType !== 'graph') return data;
  const demote = (rows: unknown): unknown =>
    Array.isArray(rows) ? rows.map((r) => (isPlainObject(r) && r.trust !== undefined ? { ...r, trust: 'inferred' } : r)) : rows;
  const out = { ...data };
  if (out.nodes !== undefined) out.nodes = demote(out.nodes);
  if (out.edges !== undefined) out.edges = demote(out.edges);
  return out;
}

/**
 * The optional `entity` on an edge widget (20260921-112107). Returns `{ entity }`
 * when `raw` is a valid `EntityRefSchema` (strict: `kind`, `id`, optional
 * `label`/`relations`, nothing else) and `{}` otherwise — never a partially
 * accepted or coerced value.
 */
function sanitizeEntity(raw: unknown): { entity?: Record<string, unknown> } {
  if (raw === undefined || raw === null) return {};
  const parsed = EntityRefSchema.safeParse(raw);
  return parsed.success ? { entity: parsed.data } : {};
}

function sanitizeWidgetType(raw: unknown): EdgeWidgetType {
  // Coercion only for callers that skipped the service-level refusal (tests,
  // projections of old events); the live path refuses first.
  return isEdgeWidgetType(raw) ? raw : 'stat';
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
