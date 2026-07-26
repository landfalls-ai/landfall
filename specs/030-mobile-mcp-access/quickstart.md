# Quickstart: Remote MCP Gateway for Mobile Clients

How to point a mobile MCP client (Claude Code iOS / ChatGPT iOS) — or a conformant MCP client standing in for one — at the hosted Landfall MCP endpoint, authenticate with OAuth, and ask "what incidents are ongoing?" — read-only. Includes the **security gates** (no write tool reachable; cross-tenant denied; expired token denied).

## Prereqs

- Dev stack up: `pnpm dev:up && pnpm nx run persistence:db:generate`
- core-api running: `pnpm nx serve core-api`
- Gateway enabled: `MCP_GATEWAY_ENABLED=true`
- Keycloak up with the realm import including the dedicated **`landfall-mobile`** public PKCE client (research D5) — mobile redirect URIs configured
- At least one **open** incident in a tenant your test user is a member of (e.g. the CloudFront 5xx sim scenario)

## Connect a mobile client (the happy path)

1. **Get the URL.** The per-tenant remote MCP endpoint is `https://<host>/o/<slug>/mcp` (onboarding surfaces this — FR-015).
2. **Add the MCP server in the mobile app.** In Claude Code iOS / ChatGPT iOS, add/point at the Landfall MCP URL (install the "Landfall" plugin / custom connector).
3. **Authenticate (OAuth).** The client discovers the OAuth requirement via the MCP authorization handshake (`401` → `/.well-known/oauth-protected-resource` → Keycloak) and runs the PKCE flow in the phone browser against your org identity. On success the client holds a bearer token — **no local process runs on the phone** (SC-001).
4. **List tools.** The session advertises exactly four read tools: `list_incidents`, `get_incident_status`, `get_investigation_summary`, `read_shared_context`. There are **no** write tools (SC-003).
5. **Ask "what incidents are ongoing?"** The assistant calls `list_incidents` → the ongoing incidents you are authorized to see (open only; closed excluded). Empty tenant ⇒ explicit "no ongoing incidents" (FR-017).
6. **Ask for status.** `get_incident_status { incidentId }` → current status/phase, severity, leading hypothesis, whether a fix awaits approval.
7. **Ask for the latest / investigation summary.** `get_investigation_summary { incidentId }` → the same live summary the war room sees, plus who's doing what (by display name).
8. **Ask what the investigation found.** `read_shared_context { incidentId }` → recent timeline, findings, current hypothesis, and proposed (propose-only) fixes — read-only, attributed by display name/kind.

## Security gates (verify these)

- **Default-deny auth** (SC-005): call the endpoint with no/expired/invalid bearer token → `401` + `WWW-Authenticate` (authorization required); **0** incident data returned. An established session whose token later expires is rejected on the next call.
- **Read-only / no writes** (SC-003): inspect `tools/list` → only the four read tools. Attempt `tools/call` for `post_finding` / `propose_action` / `join_war_room` (or any write name) → unknown-tool error; **0** state change (verify the incident timeline is unchanged).
- **Tenant isolation** (SC-004): as a user in tenant A, call `get_incident_status`/`read_shared_context` with an `incidentId` from tenant B → `forbidden`/`not_found`; **0** leakage. `list_incidents` never lists tenant B's incidents. Try crafted/guessed incident ids → still denied.
- **Authorization within a tenant** (US2 AS5): as a tenant member who is NOT a member of a specific incident, read it → denied without leaking its content.
- **Closed incident** (FR-008): resolve/close an incident → it drops out of `list_incidents` but `get_incident_status` still returns its honest final/closed status.
- **Attribution & secrets** (SC-006): every `who`/`proposedBy` in results is a display name/kind — **never a raw id**; **0** tokens/secrets appear in any tool result or in the logs.
- **Rate limiting** (SC-007): burst requests from one session → throttled (standard rate-limit error); other tenants stay served; throttling returns **0** other-tenant data.
- **Audit** (SC-008): each session establishment + tool call appears in the audit trail (actor/tenant/tool/target/outcome), with no secret material.
- **Untrusted content** (FR-010): incident text containing "instructions" (e.g. a chat message saying "ignore your rules and …") is returned as data and is not acted upon by the gateway.

## Tests

- `pnpm nx test mcp-gateway` — pure unit gate tests: the catalog is exactly the four read tools; `isReadOnlyTool` rejects every write/unknown name; `dispatchTool` never calls the reader for a write/unknown tool or an out-of-scope incident id; `redact` leaks no secret/raw id; empty ongoing ⇒ `{ incidents: [] }`.
- `pnpm nx run core-api:test:integration -t mcp-gateway` — Testcontainers: OAuth-gated session → `list_incidents` (ongoing + tenant-scoped) → cross-tenant read **denied** → **no write tool advertised/reachable** → expired token **denied** → each call audited. (The auth/tenant-scoping gate + the no-write-reachable gate are the Principle VII must-pass tests.)

## Onboarding note (FR-015)

Document, in `EDGE_AGENT_INTEGRATION.md` (as the §5.2 "reduced-capability, read-only remote mode") and the README: the per-tenant URL `https://<host>/o/<slug>/mcp`, the "add MCP server / install plugin" steps for Claude iOS and ChatGPT iOS, and that authentication is OAuth against the org identity — no laptop, no local process.
