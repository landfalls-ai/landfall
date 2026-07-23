// types.ts — the actor model + edge event vocabulary for consolidating multiple
// members' edge agents onto one incident timeline (feature 006).

/** Who + which agent produced a contribution. humanActorId is ALWAYS the verified
 * session subject (never client-supplied); agentInstanceId is server-issued at join. */
export interface ActorRef {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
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
} as const;

export type EdgeEventType = (typeof EDGE_EVENT_TYPES)[keyof typeof EDGE_EVENT_TYPES];

/** The contribution kinds an edge agent may post (maps to the event types above). */
export type ContributionKind = 'finding' | 'query' | 'hypothesis' | 'action' | 'widget';

/**
 * The widget types an edge agent may contribute to its sub-investigation
 * dashboard (feature 022). DATA-ONLY display widgets: unlike the diagnosis
 * agent's sandboxed widget pipeline, an edge widget carries a closed
 * `{widgetType,title,data}` payload the web renders as escaped text — never
 * code, never data descriptors, never resolved server-side.
 */
export const EDGE_WIDGET_TYPES = ['stat', 'chart', 'table', 'logView'] as const;
export type EdgeWidgetType = (typeof EDGE_WIDGET_TYPES)[number];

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
  joinedAt: number;
  lastActiveAt: number;
  status: PresenceStatus;
}

export interface ActivitySummaryItem {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  doing: string;
  at: number;
}

/** Default presence staleness window (ms): silent longer than this → `away`. */
export const DEFAULT_STALE_MS = 45_000;
