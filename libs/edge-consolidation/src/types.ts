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
} as const;

export type EdgeEventType = (typeof EDGE_EVENT_TYPES)[keyof typeof EDGE_EVENT_TYPES];

/** The contribution kinds an edge agent may post (maps to the event types above). */
export type ContributionKind = 'finding' | 'query' | 'hypothesis' | 'action';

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
