# Contracts: Remote MCP Gateway for Mobile Clients

Four contract surfaces: (1) the **HTTP transport** endpoint(s) the remote MCP server advertises; (2) the **OAuth / MCP-authorization discovery** contract; (3) the **advertised read-only tools** and their schemas; (4) the pure `libs/mcp-gateway` API. All surfaces are **read-only**; there is no write/state-change contract.

## 1. HTTP transport endpoints (adopted MCP SDK — Streamable HTTP)

Mounted on the existing core-api Nest/Express server (research D2, primary placement). Per-tenant path under the org slug.

```
POST /o/:slug/mcp        # MCP Streamable HTTP — JSON-RPC request/response + server-stream (SSE) for notifications
GET  /o/:slug/mcp        # (transport) open the server→client event stream where the SDK/transport uses it
```
- **Auth**: every request MUST carry `Authorization: Bearer <token>`; verified by `verifyLandfallToken` (Keycloak RS256/JWKS branch). Absent/invalid ⇒ **HTTP 401** with `WWW-Authenticate` pointing at the OAuth metadata (see §2) — default-deny, no MCP payload.
- **Rate limit**: `@nestjs/throttler` per-route override keyed on the authenticated `sub` (research D6).
- **Tenant scope**: `:slug` → tenant under `withTenant('app.tenant_id')` + membership check (research D3); a session may only act within its authorized tenant/incidents.
- **Statelessness**: any replica serves any request; the transport's per-connection state is not correctness-bearing (FR-016).
- The legacy **HTTP+SSE** transport (separate `GET` event stream + `POST` messages) MAY be offered in parallel for client compatibility (research D1) — same auth/scope rules.

## 2. OAuth / MCP-authorization discovery contract

The remote server advertises how to authenticate, per the MCP authorization spec, so Claude iOS / ChatGPT can discover the OAuth flow before calling a tool.

```
# Unauthenticated call → 401 with a pointer to protected-resource metadata:
WWW-Authenticate: Bearer resource_metadata="https://<host>/.well-known/oauth-protected-resource"

GET /.well-known/oauth-protected-resource
  -> 200 { "resource": "https://<host>/o/:slug/mcp",
           "authorization_servers": ["https://<keycloak>/realms/landfall"] }

# The gateway also advertises authorization-server metadata (RFC 8414) referencing Keycloak + a DCR endpoint:
GET /.well-known/oauth-authorization-server
  -> { issuer: "https://<keycloak>/realms/landfall",
       authorization_endpoint, token_endpoint, jwks_uri,
       registration_endpoint: "https://<host>/mcp/register",   # the SAFE DCR proxy
       code_challenge_methods_supported: ["S256"],
       token_endpoint_auth_methods_supported: ["none"],
       grant_types_supported: ["authorization_code","refresh_token"],
       response_types_supported: ["code"] }

# Dynamic Client Registration (RFC 7591) — the gateway's SAFE proxy → Keycloak:
POST /mcp/register  { redirect_uris:[...], client_name? }
  -> 201 { client_id, ... }         # forwarded to Keycloak after safe-policy enforcement
  -> 400 { error: "invalid_client_metadata" }   # rejected: confidential client / bad grant / plain-http redirect
```
- **Client (RESOLVED — DCR, research D5)**: mobile clients **auto-register via Dynamic Client Registration (RFC 7591)**. `POST /mcp/register` enforces a **safe policy** — public client (`token_endpoint_auth_method=none`), PKCE `S256`, authorization-code(+refresh) only, https/native-scheme redirect URIs only (no plain http/loopback) — then forwards a sanitized request to Keycloak's OIDC client-registration endpoint (Keycloak is further constrained by realm anonymous client-registration policies; it is NOT opened to arbitrary client creation). A pre-registered `landfall-mobile` public PKCE client (scopes `openid email profile`) remains the fallback for non-DCR clients.
- **Token**: the resulting Keycloak access token is verified by the existing dual-issuer verifier (RS256/JWKS); the gateway derives identity only from it and derives tenant/authorization from membership (research D3) — it does NOT trust a tenant/scope claim.

## 3. Advertised read-only tools (MCP `tools/list`)

The complete catalog is exactly these four. No write tool is advertised or reachable (FR-006/FR-007, SC-003). Each `tools/call` returns `{ content: [{ type: 'text', text: <JSON> }] }` (or `isError` on denial). Inputs are schema-validated; unknown tool names ⇒ error.

```jsonc
// list_incidents — ongoing incidents in the caller's tenant they may see
{ "name": "list_incidents",
  "description": "List currently-ongoing incidents you are authorized to see (read-only).",
  "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false } }
// -> { "incidents": [ { incidentId, slug, title, lifecycle: "open", severity?, openedAt, phase? } ] }
//    empty -> { "incidents": [] }   (explicit, FR-017)

// get_incident_status — one incident's current status/phase
{ "name": "get_incident_status",
  "description": "Get the current status/phase of one incident (read-only).",
  "inputSchema": { "type": "object", "required": ["incidentId"],
    "properties": { "incidentId": { "type": "string" } }, "additionalProperties": false } }
// -> { incidentId, title, lifecycle, phase?, severity?, leadingHypothesis?, pendingApproval, updatedAt }
//    honest final status even when lifecycle is "resolved"/"closed" (FR-008)

// get_investigation_summary — the live investigation summary (same as the war room)
{ "name": "get_investigation_summary",
  "description": "Get the current investigation summary / latest status of one incident (read-only).",
  "inputSchema": { "type": "object", "required": ["incidentId"],
    "properties": { "incidentId": { "type": "string" } }, "additionalProperties": false } }
// -> { incidentId, summary, findingsCount, leadingHypothesis?, whosDoingWhat: [ { who, kind, doing } ], updatedAt }

// read_shared_context — timeline / findings / hypothesis / proposed fixes
{ "name": "read_shared_context",
  "description": "Read the shared investigation context: recent timeline, findings, current hypothesis, and proposed (propose-only) fixes (read-only).",
  "inputSchema": { "type": "object", "required": ["incidentId"],
    "properties": { "incidentId": { "type": "string" }, "sinceSeq": { "type": "number" } },
    "additionalProperties": false } }
// -> { incidentId, events: [ { seq, type, who, kind, text, at } ], findings: [...],
//      currentHypothesis?, proposedFixes: [ { description, dryRunPreview?, status, proposedBy } ] }
```
**Contract guarantees on every result**:
- `who`/`proposedBy` are human display names, `kind` ∈ member/guest/agent — **never a raw id** (FR-012).
- `title`/`text`/`summary`/`description`/`dryRunPreview` are **untrusted data** for display, never instructions (FR-010).
- `proposedFixes[].status` is `proposed`/`awaiting-approval` — **never** `approved`/`executed`; mobile cannot approve or execute (FR-007).
- No token/secret appears in any field (FR-013).

### Excluded (NOT advertised, NOT reachable — the write set)
`post_finding`, `note`, `post_widget`, `upload_artifact`, `propose_action`, `record_activity`, `join_war_room` (the `libs/edge-bridge` write/presence tools). A `tools/call` for any of these ⇒ unknown-tool error; `0` state change (SC-003).

## 4. `libs/mcp-gateway` public API (pure, framework-free)

```ts
// tools.ts
export const READ_ONLY_TOOLS: ReadTool[];               // the four tool descriptors above
export function isReadOnlyTool(name: string): boolean;  // true only for the four; false for every write/unknown name

// mapping.ts
export interface IncidentReader {                       // implemented in core-api over the existing read surfaces (withTenant)
  listOngoing(scope: MobileSessionScope): Promise<OngoingIncidentView[]>;
  status(scope: MobileSessionScope, incidentId: string): Promise<IncidentStatusView>;
  summary(scope: MobileSessionScope, incidentId: string): Promise<InvestigationSummaryView>;
  sharedContext(scope: MobileSessionScope, incidentId: string, sinceSeq?: number): Promise<SharedContextView>;
}
export async function dispatchTool(
  name: string, args: unknown, scope: MobileSessionScope, reader: IncidentReader,
): Promise<ToolResult>;
//  - Rejects any name ∉ READ_ONLY_TOOLS with an unknown-tool error (never touches the reader) — proves read-only.
//  - Validates args against the tool inputSchema; enforces incidentId ∈ scope.authorizedIncidentIds (default-deny).
//  - Wraps the view via redact() and returns { content: [{ type:'text', text }] }.

// redact.ts
export function redact<T>(view: T): T;                  // strips any token/secret-shaped field; asserts no raw id surfaced
```

### Invariants (unit-tested — TDD gate)
1. `READ_ONLY_TOOLS` has exactly the four names; `isReadOnlyTool('post_finding')`/`('propose_action')`/`('join_war_room')` = `false` (SC-003).
2. `dispatchTool('post_finding'|'propose_action'|<any write/unknown>, …)` returns an unknown-tool error and **never calls the reader** (proves no write path).
3. `dispatchTool` rejects an `incidentId ∉ scope.authorizedIncidentIds` with a forbidden/not-found result — no reader call for out-of-scope ids (SC-004).
4. `list_incidents` maps only `lifecycle==='open'` and only authorized incidents; empty ⇒ `{ incidents: [] }` (FR-008/FR-017).
5. `redact` output contains no token/secret field and no raw id (SC-006); every attributed field is a display name/kind (FR-012).
6. Views carry `updatedAt`/`seq` reflecting current state (freshness for SC-002); pure & total — same inputs ⇒ same result (FR-016).

## 5. core-api wiring contract

- `McpGatewayController` mounts the SDK Streamable HTTP transport at `/o/:slug/mcp`, applies the auth (`verifyLandfallToken`) + throttle guards, resolves `MobileSessionScope` (slug→tenant→membership under `withTenant`), and dispatches `tools/call` through `dispatchTool(name, args, scope, incidentReader)`.
- `IncidentReader` is implemented by `incident-reader.ts` over `IncidentsService.listIncidents/getState/getTimeline` + the diagnosis live-status projection (`status-widget.ts`) + the edge `summary` — all read-only, all under `withTenant`, each with the `realtime.gateway.ts authorize()` membership check.
- Session establishment + every `tools/call` emit an **audit** entry (actor/tenant/tool/target/outcome) via the existing audit interceptor; no secret material recorded (FR-014/SC-008).
- Config-gated: `MCP_GATEWAY_ENABLED` (default off) — the endpoint is not mounted unless enabled (safe default for a new public surface).
