// types.ts — the pure, framework-free type surface for the remote MCP gateway
// (feature 030). Everything here is either an ephemeral, token-derived value
// (the session scope) or a READ projection of the existing event-sourced
// incident timeline shaped for a mobile tool response. There are NO write
// shapes: the remote gateway is a read-only lens (FR-006/FR-007).
//
// Attribution reuses the participant identity shape (displayName / kind) from
// @landfall/edge-consolidation; nothing here ever surfaces a raw id.

/** Participant kind — attribution only (mirrors @landfall/edge-consolidation). */
export type ParticipantKind = 'member' | 'guest' | 'agent';

/** Incident lifecycle derived from the incident state projection; `open` ⇒ "ongoing". */
export type IncidentLifecycle = 'open' | 'resolved' | 'closed';

/** The complete remote read-only tool catalog — exactly these four names. */
export type ReadToolName =
  | 'list_incidents'
  | 'get_incident_status'
  | 'get_investigation_summary'
  | 'read_shared_context';

/**
 * Ephemeral, token-derived authorization scope for one mobile MCP session.
 * NEVER persisted; recomputed per request from the verified principal + the
 * org membership resolved under RLS. `tenantId` is resolved from the org slug,
 * NOT taken from a token claim (research D3).
 */
export interface MobileSessionScope {
  /** Authenticated subject (audit only; never surfaced to other users). */
  sub: string;
  /** The caller's human name (from the token `name`/profile claim). */
  displayName: string;
  /** member/guest — mobile is a human lens. */
  kind: ParticipantKind;
  /** Resolved from the org slug under RLS — NOT from a token claim. */
  tenantId: string;
  /** The org slug the session operates in. */
  slug: string;
  /** Incidents this identity may see (from membership under withTenant). */
  authorizedIncidentIds: string[];
}

/** Advertised metadata for the hosted endpoint (static per deployment/tenant). */
export interface RemoteEndpointDescriptor {
  /** The hosted MCP endpoint URL (per-tenant path under the org slug). */
  url: string;
  /** Exactly the four read tools — the advertised catalog. */
  tools: ReadToolName[];
  /** MCP authorization discovery metadata (OAuth issuer / PKCE / DCR). */
  authorization: {
    protectedResourceMetadataUrl: string;
    authorizationServers: string[];
  };
}

/** One MCP tool descriptor (name + human description + JSON-Schema input). */
export interface ReadTool {
  name: ReadToolName;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description?: string }>;
    required?: string[];
    additionalProperties: false;
  };
}

/** MCP tool-result envelope. `text` carries the JSON-serialized view. */
export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

// --- Read projections (tool response shapes) ---

/** `list_incidents` element — an open/active incident the caller may see. */
export interface OngoingIncidentView {
  incidentId: string;
  slug: string;
  title: string;
  lifecycle: IncidentLifecycle;
  severity?: string;
  openedAt: string;
  phase?: string;
}

/** `get_incident_status` result — one incident's current status projection. */
export interface IncidentStatusView {
  incidentId: string;
  title: string;
  lifecycle: IncidentLifecycle;
  phase?: string;
  severity?: string;
  leadingHypothesis?: string;
  /** Whether a propose-only fix is awaiting human approval. */
  pendingApproval: boolean;
  updatedAt: string;
}

/** `get_investigation_summary` result — the live investigation summary. */
export interface InvestigationSummaryView {
  incidentId: string;
  summary: string;
  findingsCount: number;
  leadingHypothesis?: string;
  whosDoingWhat: Array<{ who: string; kind: ParticipantKind; doing: string }>;
  updatedAt: string;
}

/** One recent timeline event, attributed by display name (never a raw id). */
export interface ContextEvent {
  seq: number;
  type: string;
  who: string;
  kind: ParticipantKind;
  text: string;
  at: string;
}

/**
 * A propose-only fix. `status` is ALWAYS `proposed`/`awaiting-approval` — never
 * `approved`/`executed`; mobile can neither approve nor execute (FR-007).
 */
export interface ProposedFixView {
  description: string;
  dryRunPreview?: string;
  status: 'proposed' | 'awaiting-approval';
  proposedBy: string;
}

/** `read_shared_context` result — the shared investigation context. */
export interface SharedContextView {
  incidentId: string;
  events: ContextEvent[];
  findings: ContextEvent[];
  currentHypothesis?: string;
  proposedFixes: ProposedFixView[];
}

/**
 * The read-only facade the gateway dispatches through. Implemented in core-api
 * over the existing incident-scoped read surfaces, all under `withTenant` RLS
 * with a per-incident membership check. Every method is read-only.
 */
export interface IncidentReader {
  listOngoing(scope: MobileSessionScope): Promise<OngoingIncidentView[]>;
  status(scope: MobileSessionScope, incidentId: string): Promise<IncidentStatusView>;
  summary(scope: MobileSessionScope, incidentId: string): Promise<InvestigationSummaryView>;
  sharedContext(
    scope: MobileSessionScope,
    incidentId: string,
    sinceSeq?: number,
  ): Promise<SharedContextView>;
}
