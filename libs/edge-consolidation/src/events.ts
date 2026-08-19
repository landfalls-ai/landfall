// events.ts — builders that turn an edge action into a { type, payload } ready to
// append to the incident timeline. The actor-model fields (humanActorId +
// agentInstanceId) are stamped on every payload for attribution. Callers pass
// humanActorId from the VERIFIED SESSION — never from client input (INV-1).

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
      return { type: EDGE_EVENT_TYPES.finding, payload: { ...payload, text: String(body.text ?? ''), resource: body.resource, provenance: body.provenance, codeRef: body.codeRef, snippet: body.snippet } };
    case 'note':
      // Same event type as a finding (readers unchanged) plus the note marker.
      // Deliberately NOT `payload.kind`, which base() already uses for the
      // participant kind (member/guest/agent).
      return { type: EDGE_EVENT_TYPES.finding, payload: { ...payload, text: String(body.text ?? ''), resource: body.resource, provenance: body.provenance, codeRef: body.codeRef, snippet: body.snippet, contributionKind: 'note' } };
    case 'query':
      return { type: EDGE_EVENT_TYPES.query, payload: { ...payload, source: body.source, operation: body.operation, resource: body.resource } };
    case 'hypothesis':
      return { type: EDGE_EVENT_TYPES.hypothesis, payload: { ...payload, statement: String(body.statement ?? ''), confidence: body.confidence } };
    case 'action':
      // propose-only: keep description + dry-run preview; DROP any execution field.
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
          data: isPlainObject(body.data) ? body.data : {},
        },
      };
  }
}

function sanitizeWidgetType(raw: unknown): EdgeWidgetType {
  return (EDGE_WIDGET_TYPES as readonly string[]).includes(String(raw))
    ? (String(raw) as EdgeWidgetType)
    : 'stat';
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
