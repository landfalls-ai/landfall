// cluster-events.ts: specs/20261003-020000-k8s-cluster-agent (task S9). The two timeline
// events that say a Kubernetes cluster is, or is no longer, part of an investigation.
//
//   cluster.involved    server-only (`SERVER_ONLY_EVENT_TYPES`). Landfall appends it
//                       in-process: when a person adds the cluster to the room
//                       (`reason: 'person'`, through POST .../clusters/:connectionId/involve,
//                       attributed to that person), and in milestone 2 when the server
//                       accepts an agent's match against a hint it offered
//                       (`reason: 'match'`, with the matched objects) or when the alert
//                       names the cluster (`reason: 'trigger'`). No client can post one:
//                       an agent able to post it could involve its cluster anywhere.
//   cluster.uninvolved  human-only (`HUMAN_ONLY_EVENT_TYPES`), appended only through
//                       POST .../clusters/:connectionId/uninvolve so it names a cluster the
//                       room actually has. Taking a cluster out of the investigation is the
//                       people's call; the server stamps the member's display name.
//
// Involvement gates the CLUSTER only. Every other source in the room stays exactly as it
// is (senior design review M1): the fold below is read by the involvement rule, never by
// the attached-sources scope.
import { z } from 'zod';

export const CLUSTER_INVOLVED_EVENT = 'cluster.involved' as const;
export const CLUSTER_UNINVOLVED_EVENT = 'cluster.uninvolved' as const;
export const CLUSTER_EVENT_TYPES = [CLUSTER_INVOLVED_EVENT, CLUSTER_UNINVOLVED_EVENT] as const;

/**
 * specs/20261003-030000-mysql-signals: the agent products that share this event pair. A
 * `kubernetes` connection is one cluster agent, a `mysql` connection one MySQL agent. An event
 * without `integrationId` is a cluster's (every event written before the MySQL agent).
 */
export const AGENT_INTEGRATION_IDS = ['kubernetes', 'mysql'] as const;
export type AgentIntegrationId = (typeof AGENT_INTEGRATION_IDS)[number];

export function isAgentIntegrationId(value: unknown): value is AgentIntegrationId {
  return typeof value === 'string' && (AGENT_INTEGRATION_IDS as readonly string[]).includes(value);
}

/** One agent connection's key across integrations: two connections may share an id. */
export function agentScopeKey(integrationId: string, connectionId: string): string {
  return `${integrationId}/${connectionId}`;
}

/** Why a cluster is part of the investigation. `match` and `trigger` arrive in milestone 2. */
export const CLUSTER_INVOLVEMENT_REASONS = ['person', 'match', 'trigger'] as const;
export type ClusterInvolvementReason = (typeof CLUSTER_INVOLVEMENT_REASONS)[number];

/** A Kubernetes connection id, the same shape every connection id has. */
const ConnectionId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** One object the agent matched against a hint the server offered (milestone 2). */
export const ClusterMatchSchema = z.object({
  hint: z.object({ kind: z.string().min(1).max(40), value: z.string().min(1).max(253) }),
  kind: z.string().min(1).max(63),
  namespace: z.string().max(253).optional(),
  name: z.string().min(1).max(253),
});
export type ClusterMatch = z.infer<typeof ClusterMatchSchema>;

export const ClusterInvolvedPayloadSchema = z.object({
  connectionId: ConnectionId,
  /** Which agent product the connection is; absent means `kubernetes`. */
  integrationId: z.enum(AGENT_INTEGRATION_IDS).optional(),
  /** The connection's label, for the room card ("Cluster prod-eu ..."). */
  cluster: z.string().min(1).max(120),
  reason: z.enum(CLUSTER_INVOLVEMENT_REASONS),
  matches: z.array(ClusterMatchSchema).max(20).optional(),
  /** For `reason: 'person'`: who added it, stamped by the server. */
  displayName: z.string().optional(),
});
export type ClusterInvolvedPayload = z.infer<typeof ClusterInvolvedPayloadSchema>;

export const ClusterUninvolvedPayloadSchema = z.object({
  connectionId: ConnectionId,
  integrationId: z.enum(AGENT_INTEGRATION_IDS).optional(),
  cluster: z.string().min(1).max(120).optional(),
  /** Server-stamped like every other human-only type. */
  displayName: z.string().optional(),
});
export type ClusterUninvolvedPayload = z.infer<typeof ClusterUninvolvedPayloadSchema>;

/** The payload schemas, by type, for the append-boundary lookup. */
export const CLUSTER_EVENT_PAYLOAD_SCHEMAS = {
  [CLUSTER_INVOLVED_EVENT]: ClusterInvolvedPayloadSchema,
  [CLUSTER_UNINVOLVED_EVENT]: ClusterUninvolvedPayloadSchema,
} as const;

/** What one live involvement looks like after the fold. */
export interface LiveClusterInvolvement {
  connectionId: string;
  integrationId: AgentIntegrationId;
  cluster: string;
  reason: ClusterInvolvementReason;
  /** The seq of the `cluster.involved` that made it live. */
  seq: number;
}

/** The minimum of a timeline row the fold reads. */
export interface ClusterEventRow {
  seq?: number | bigint | null;
  type?: string | null;
  payload?: unknown;
}

function seqOf(row: ClusterEventRow): number {
  return typeof row.seq === 'bigint' ? Number(row.seq) : typeof row.seq === 'number' ? row.seq : -1;
}

/**
 * The agent connections (clusters, MySQL agents) involved in an incident right now, keyed by
 * `agentScopeKey(integrationId, connectionId)`: every `cluster.involved` without a later
 * `cluster.uninvolved` for the same connection. Rows are folded in seq order
 * whatever order they arrive in; a malformed row is skipped. A second
 * `cluster.involved` for an already-live connection keeps the first (involvement is
 * idempotent). Whether the incident is still open is the caller's question: a resolved
 * incident involves nothing (FR-010), which this fold does not know.
 */
export function foldClusterInvolvement(rows: readonly ClusterEventRow[]): Map<string, LiveClusterInvolvement> {
  const live = new Map<string, LiveClusterInvolvement>();
  for (const row of [...rows].sort((a, b) => seqOf(a) - seqOf(b))) {
    if (row.type === CLUSTER_INVOLVED_EVENT) {
      const parsed = ClusterInvolvedPayloadSchema.safeParse(row.payload);
      if (!parsed.success) continue;
      const integrationId = parsed.data.integrationId ?? 'kubernetes';
      const key = agentScopeKey(integrationId, parsed.data.connectionId);
      if (live.has(key)) continue;
      live.set(key, {
        connectionId: parsed.data.connectionId,
        integrationId,
        cluster: parsed.data.cluster,
        reason: parsed.data.reason,
        seq: seqOf(row),
      });
    } else if (row.type === CLUSTER_UNINVOLVED_EVENT) {
      const parsed = ClusterUninvolvedPayloadSchema.safeParse(row.payload);
      if (parsed.success) live.delete(agentScopeKey(parsed.data.integrationId ?? 'kubernetes', parsed.data.connectionId));
    }
  }
  return live;
}
