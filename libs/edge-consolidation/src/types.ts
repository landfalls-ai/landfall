// types.ts — the actor model + edge event vocabulary for consolidating multiple
// members' edge agents onto one incident timeline (feature 006).
import { dataOnlyTypes, type WidgetType } from '@landfall/widget-catalog';

/** Participant kind — drives how a name is sourced and shown (feature 024). */
export type ParticipantKind = 'member' | 'guest' | 'agent';

/** Who + which agent produced a contribution. humanActorId is ALWAYS the verified
 * session subject (never client-supplied); agentInstanceId is server-issued at join.
 * `displayName`/`kind` (feature 024) are resolved server-side at event-write time and
 * stamped on the payload so every surface renders a human name — never the raw id. */
export interface ActorRef {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: ParticipantKind;
}

/** The edge timeline event types (pass through the incident projection's
 * forward-compatible default — not folded into core incident state). */
export const EDGE_EVENT_TYPES = {
  joined: 'edge.participant.joined',
  heartbeat: 'edge.participant.heartbeat',
  left: 'edge.participant.left',
  finding: 'edge.finding',
  query: 'edge.query',
  hypothesis: 'edge.hypothesis',
  actionProposed: 'edge.action.proposed',
  widget: 'edge.widget',
  /**
   * Landfall Edge (T068, FR-008/FR-011): one automatically-captured
   * investigation step, SUMMARIZED. Additive — it replaces nothing, and every
   * existing reader passes it through the incident projection's
   * forward-compatible default exactly as it already does for the other
   * `edge.*` types.
   *
   * ⚠️ ITS OWN TYPE RATHER THAN AN `edge.finding` WITH A MARKER, unlike `note`
   * (which deliberately reuses `edge.finding` so nothing had to change). The two
   * cases are not alike: a note is something a person chose to say and belongs
   * beside a finding, whereas capture is continuous machine-generated
   * background. A real incident in this repo produced 2,034 events with three
   * agents, and FR-008 raises that — folding capture into `edge.finding` would
   * make every existing count of "findings" wrong the day Edge ships, silently,
   * on every surface that renders one.
   */
  captureSummarized: 'edge.capture.summarized',
} as const;

export type EdgeEventType = (typeof EDGE_EVENT_TYPES)[keyof typeof EDGE_EVENT_TYPES];

/** The contribution kinds an edge agent may post (maps to the event types above).
 * Feature 20260817-095429: `note` is stored as the SAME `edge.finding` event
 * type as a finding, with an additive `contributionKind: 'note'` marker, so every
 * existing reader keeps working and the room can stop counting notes as findings. */
export const CONTRIBUTION_KINDS = ['finding', 'note', 'query', 'hypothesis', 'action', 'widget', 'capture'] as const;
export type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];

/**
 * The widget types an edge agent may contribute to its sub-investigation
 * dashboard (feature 022). DATA-ONLY display widgets: unlike the diagnosis
 * agent's sandboxed widget pipeline, an edge widget carries a closed
 * `{widgetType,title,data}` payload the web renders as escaped text — never
 * code, never data descriptors, never resolved server-side.
 */
// Feature 20260904-130050: every data-only catalog type (geo and timeline included),
// read from the one widget catalog. codeFinding is NOT among them: it is produced
// only by the finding path (a real finding seq, a server-built permalink).
//
// 20260921-140000: `events` and `graph` join automatically, and that is the right
// answer rather than an oversight. Both are data-only, both validate through the same
// closed contract, and neither carries anything a renderer follows — an audit event's
// sourceIp is text and is never linked, and a graph node's entity resolves to an
// in-app resource page, not an external URL. The `findings` type, which would have
// carried an external link supplied by whoever posted the payload, was deliberately
// kept out of that feature; see its spec for why that is a decision of its own.
export const EDGE_WIDGET_TYPES: readonly WidgetType[] = dataOnlyTypes();
export type EdgeWidgetType = WidgetType;

/** A minimal timeline event shape the projections read (subset of TimelineEventDto). */
export interface EdgeTimelineEvent {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export type PresenceStatus = 'present' | 'away' | 'left';

export interface PresenceEntry {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: ParticipantKind;
  joinedAt: number;
  lastActiveAt: number;
  status: PresenceStatus;
}

export interface ActivitySummaryItem {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: ParticipantKind;
  doing: string;
  at: number;
}

/** Derive an initials glyph from a human display name (never from a raw id). */
export function initialsOf(displayName: string): string {
  const parts = displayName.trim().split(/[\s._@-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return displayName.trim().slice(0, 2).toUpperCase() || '??';
}

/** Sanitize a user/guest/agent-supplied name: trim, cap length, strip control chars.
 * Returns '' when there is no usable name (caller must then reject/soft-fallback). */
export function sanitizeDisplayName(raw: unknown, max = 60): string {
  // strip ASCII control chars (incl. newlines) so a name cannot break layout or
  // smuggle formatting; collapse whitespace; cap length. Rendering still escapes.
  const s = String(raw ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.slice(0, max);
}

/** Default presence staleness window (ms): silent longer than this → `away`. */
export const DEFAULT_STALE_MS = 45_000;
