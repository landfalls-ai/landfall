# Data Model: Remote MCP Gateway for Mobile Clients

This feature is **read-only** and introduces **no new tables and no new persisted incident state**. Every entity below is either (a) an **ephemeral, token-derived** value (the session/scope) or (b) a **read projection** of the existing event-sourced incident timeline, shaped for a mobile tool response. Types live in `libs/mcp-gateway/src/types.ts`. Attribution reuses the participant identity shape (`displayName`/`initials`/`kind`) from `@landfall/edge-consolidation`; nothing surfaces a raw id.

## Enumerations

- `ParticipantKind = 'member' | 'guest' | 'agent'` (reused — attribution only)
- `IncidentLifecycle = 'open' | 'resolved' | 'closed'` (from the existing incident state projection; `open` ⇒ "ongoing")
- `ReadToolName = 'list_incidents' | 'get_incident_status' | 'get_investigation_summary' | 'read_shared_context'` (the complete remote catalog — read-only)

## Ephemeral entities (NOT persisted)

### MobileSessionScope (token-derived, per connection)
Derived from the verified `Principal` (Keycloak branch of `verifyLandfallToken`) + the resolved org membership. Never stored; recomputed per request; audited on establishment.
| Field | Type | Notes |
|---|---|---|
| `sub` | string | authenticated subject (audit only, never surfaced to other users) |
| `displayName` | string | the caller's human name (from the `name`/profile claim) |
| `kind` | `ParticipantKind` | `member`/`guest` (mobile is a human lens) |
| `tenantId` | string (UUID) | resolved from the org slug under RLS — NOT from a token claim (research D3) |
| `slug` | string | org slug the session is operating in |
| `authorizedIncidentIds` | string[] | incidents this identity may see (from membership under `withTenant`) — the visibility set |

### RemoteEndpointDescriptor (advertised metadata; static per deployment/tenant)
| Field | Type | Notes |
|---|---|---|
| `url` | string | the hosted MCP endpoint URL (per-tenant path, e.g. `/mcp` under the org slug) |
| `tools` | `ReadToolName[]` | exactly the four read tools — the advertised catalog |
| `authorization` | object | MCP authorization discovery metadata → the OAuth issuer/PKCE client (from the adopted SDK) |

## Read projections (tool response shapes — projections of the timeline)

### OngoingIncidentView (`list_incidents` element)
| Field | Type | Notes |
|---|---|---|
| `incidentId` | string | id |
| `slug` | string | org slug |
| `title` | string | human-readable incident title (untrusted display data) |
| `lifecycle` | `IncidentLifecycle` | `open` for the ongoing list |
| `severity` | string? | if present in state |
| `openedAt` | string (ISO) | when it opened |
| `phase` | string? | current investigation phase |

`list_incidents` returns `{ incidents: OngoingIncidentView[] }` filtered to `lifecycle === 'open'` AND `incidentId ∈ scope.authorizedIncidentIds`. Empty ⇒ `{ incidents: [] }` (explicit, FR-017).

### IncidentStatusView (`get_incident_status`)
| Field | Type | Notes |
|---|---|---|
| `incidentId` | string | |
| `title` | string | untrusted display data |
| `lifecycle` | `IncidentLifecycle` | honest even when `resolved`/`closed` (FR-008) |
| `phase` | string? | current phase |
| `severity` | string? | |
| `leadingHypothesis` | string? | current hypothesis (untrusted data), attributed |
| `pendingApproval` | boolean | whether a fix is awaiting human approval (propose-only) |
| `updatedAt` | string (ISO) | last state change (freshness) |

Projected from `IncidentsService.getState` + the diagnosis live-status projection (`status-widget.ts`).

### InvestigationSummaryView (`get_investigation_summary`)
| Field | Type | Notes |
|---|---|---|
| `incidentId` | string | |
| `summary` | string | the live investigation summary text (same as the war room's `w-status`), untrusted data |
| `findingsCount` | number | count of findings so far |
| `leadingHypothesis` | string? | attributed |
| `whosDoingWhat` | `{ who: string; kind: ParticipantKind; doing: string }[]` | from the edge summary — `who` is displayName, never a raw id |
| `updatedAt` | string (ISO) | |

### SharedContextView (`read_shared_context`)
| Field | Type | Notes |
|---|---|---|
| `incidentId` | string | |
| `events` | `ContextEvent[]` | recent timeline events (bounded, e.g. last N), read-only |
| `findings` | `ContextEvent[]` | findings subset, attributed |
| `currentHypothesis` | string? | |
| `proposedFixes` | `ProposedFixView[]` | propose-only; each clearly not executed / not approvable from mobile (FR-007) |

```
ContextEvent = { seq: number; type: string; who: string; kind: ParticipantKind; text: string; at: string }
ProposedFixView = { description: string; dryRunPreview?: string; status: 'proposed' | 'awaiting-approval'; proposedBy: string }
```
`who`/`proposedBy` are display names (never raw ids). `text`/`description`/`dryRunPreview` are **untrusted data** returned as-is for display, never as instructions (FR-010). Projected from `IncidentsService.getTimeline` (optionally `sinceSeq`).

## Tool result envelope

Every tool returns an MCP `ToolResult` — `{ content: [{ type: 'text', text }], isError? }` — where `text` is the JSON-serialized view above. A `redact()` pass (`libs/mcp-gateway/src/redact.ts`) guarantees no token/secret and no raw participant id appears in any result (FR-013/FR-012, SC-006).

## Authorization / tenancy invariants (unit + integration tested)

1. **Default-deny auth**: a tool call with no valid token ⇒ MCP "authorization required", `0` incident data returned (FR-004/SC-005).
2. **Tenant-scoped**: `list_incidents`/reads only ever return incidents in `scope.tenantId` and `∈ scope.authorizedIncidentIds`; a crafted `incidentId` from another tenant ⇒ `not_found`/`forbidden`, `0` leakage (FR-005/SC-004).
3. **Read-only catalog**: the advertised tool list equals `ReadToolName` (four tools); any other/`write` tool name ⇒ unknown-tool error, `0` state change (FR-006/FR-007/SC-003).
4. **Ongoing filter**: `list_incidents` returns only `lifecycle==='open'`; a closed incident is absent from the list but readable with honest `lifecycle` via `get_incident_status` (FR-008).
5. **Projection freshness**: each view reflects the latest timeline state (no independent mutable copy) — same authoritative state as the war room (FR-009/SC-002).
6. **Attribution**: every `who`/`proposedBy`/`kind` is a resolved display name/kind — `0` raw ids surfaced (FR-012/SC-006).
7. **No secrets**: `0` tokens/secrets in any `ToolResult` or log line (FR-013/SC-006).
8. **Untrusted content**: returned `text`/`description` are data; the mapping/redaction never elevates them to instructions (FR-010).
9. **Empty explicit**: no authorized ongoing incidents ⇒ `{ incidents: [] }`, not an error/fabrication (FR-017).
10. **Stateless**: identical `(token, args)` on any replica ⇒ identical result; no server-persisted session authority (FR-016).

## No schema/migration changes

- **No new tables, no migrations.** The gateway only reads existing projections under RLS.
- Sessions are ephemeral (token-derived). Audit entries use the existing audit sink (no new schema).
- Config additions only: `MCP_GATEWAY_ENABLED` (default off), the mobile OAuth client id, and rate-limit knobs (`libs/config`).
