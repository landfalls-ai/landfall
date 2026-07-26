# Research: Remote MCP Gateway for Mobile Clients

Phase 0 — decisions and rationale. The spec had **no `[NEEDS CLARIFICATION]` markers**; the open questions here are design choices resolved against the constitution and the existing codebase. Where the user's intent left a value open, the choice is recorded here and in the spec's Assumptions (informed defaults). **Two decisions (D1 transport, D2 placement, D5 mobile OAuth client) are flagged for human confirmation before implementation** because they set the internet-facing security surface.

## D1 — Remote transport: adopt the MCP SDK's Streamable HTTP (not hand-rolled)

**Decision**: Adopt the official **Model Context Protocol TypeScript SDK** (`@modelcontextprotocol/sdk`) and expose the remote endpoint over its **Streamable HTTP** server transport (the current MCP spec transport), noting the older **HTTP+SSE** transport for client compatibility. Do **not** extend the hand-rolled stdio protocol in `libs/edge-bridge/src/mcp.mjs` (protocol version pinned at `2024-11-05`) to a public HTTP surface.
**Rationale**: Principle I (buy/adopt for infra-shaped capability). A public remote MCP endpoint must implement the MCP **authorization** handshake (protected-resource metadata + `WWW-Authenticate` challenge → OAuth) that Claude iOS / ChatGPT rely on to discover how to sign in; that surface is part of the evolving MCP spec and is exactly what the SDK maintains. Hand-rolling it (as the stdio bridge hand-rolls the tools surface) would reinvent an auth/transport spec and risk client-incompat and security bugs. The stdio bridge's `handleMcpMessage` is a clean pure seam but was deliberately built dependency-free for a private, local, non-authenticating channel — the opposite of a public authenticated one.
**Alternatives rejected**: Extend `libs/edge-bridge/src/mcp.mjs` with an HTTP/SSE transport + a hand-rolled OAuth discovery — rejected: reimplements an evolving auth spec (Principle I violation) and couples the private stdio protocol to a public surface. Plain REST (no MCP) — rejected: the user explicitly wants mobile MCP clients (Claude iOS, ChatGPT) to "install the plugin," which requires the MCP transport + tool contract.
**Flag**: transport version/selection (Streamable HTTP vs also offering the legacy SSE transport for older clients) is a compatibility call to confirm against the exact Claude iOS / ChatGPT client requirements at build time.

## D2 — Service placement: in-core-api `McpGatewayModule` (primary) vs a dedicated `apps/mcp-gateway` app  ⚑ FLAGGED

**Decision (recommended)**: Host the remote MCP transport **inside `apps/core-api`** as a new `McpGatewayModule`, mounting the SDK's Streamable HTTP handler on the existing Nest/Express server (e.g. at `/mcp`). Keep the pure tool catalog + mapping in `libs/mcp-gateway`.
**Rationale**: The authoritative incident **read surfaces already live in core-api** — `IncidentsService.listIncidents(slug)` / `getState` / `getTimeline` (`apps/core-api/src/incidents/incidents.controller.ts`), the diagnosis **live-status projection** (`apps/core-api/src/diagnosis/status-widget.ts`), and the **edge "who's-doing-what" summary** (`apps/core-api/src/edge/edge.controller.ts` `GET …/edge/summary`). core-api also already has the dual-issuer `verifyLandfallToken`, the `SessionAuthGuard`, the global `@nestjs/throttler` guard, the audit interceptor, and the `withTenant('app.tenant_id')` RLS path (used by `realtime.gateway.ts`). Hosting in-core-api reuses all of that in-process as a **single enforcement point** with no second network hop and no duplicated projection logic — the strongest reuse (Principle I) and isolation (Principle II) posture with the least new code.
**Alternative (documented, flagged)**: A dedicated public-facing `apps/mcp-gateway` NestJS app (mirroring the thin `apps/gateway` — `AuthModule` + `TenantContextMiddleware` + `ThrottlerModule` + `AuditModule` + `HealthModule`). Advantages: isolates the internet-facing surface from the main API (blast-radius), independent scaling + independent (tighter) rate limits, independent deploy cadence. Costs: it cannot call core-api's in-process read services, so it must either (a) call core-api's existing incident-scoped read **HTTP** endpoints forwarding the caller's bearer token (exactly as `libs/edge-bridge` `EdgeBridgeClient` does — reuses core-api guards/RLS as the enforcement point, at the cost of a network hop) or (b) extract the projection logic into shared libs (scope creep). Option (a) is viable and keeps a single enforcement point in core-api.
**Recommendation to confirm**: Start in-core-api (fastest, maximal reuse, single enforcement point); revisit a dedicated app if/when the public surface needs independent scaling or a hardened network boundary. **Please confirm placement before implementation** — it is a security-surface + operational decision.

## D3 — Auth + tenant-scoping (reuse 024; tenant is NOT a token claim)

**Decision**: Reuse `libs/auth` `verifyLandfallToken(token, { sessionSecret, keycloak })`; the mobile path is the **Keycloak RS256/JWKS** branch (issuer `${KEYCLOAK_URL}/realms/landfall`). The verified `Principal` gives `sub`/`email`/`displayName`/`kind`/`roles` but **carries no tenant/org claim** and (today) has **no audience/scope check** on Keycloak tokens. Therefore tenant-scoping is enforced **not** by trusting a token claim but by the existing **slug → tenant → `withTenant('app.tenant_id')` RLS + per-incident membership check** path — precisely the `RealtimeGateway.authorize()` pattern (`apps/core-api/src/realtime/realtime.gateway.ts`: resolve tenant from slug, `withTenant`, assert active `membership` + incident existence, default-deny `forbidden`/`not_found`).
**Rationale**: Principle II (default-deny, zero cross-tenant leakage) + Principle I (reuse 024 identity). The gateway must resolve which tenant/incidents the authenticated user may see from the **membership records under RLS**, since the token alone does not assert tenant. This is the same enforcement the realtime WebSocket already trusts, so the mobile read path inherits the identical isolation guarantee (SC-004).
**Consideration recorded**: because `verifyLandfallToken` does not validate `aud`/`scp` on Keycloak tokens, the gateway MUST NOT infer authorization from the token beyond identity; all authorization is the membership/RLS check. If per-surface scoping is later desired (e.g. a `mcp:read` scope), that is an additive hardening on the verifier, out of scope here.
**Alternatives rejected**: Trust a tenant/org claim in the token — rejected: no such claim exists and inventing one would bypass the authoritative membership check. A gateway-local allow-list — rejected: duplicates membership state, drift risk.

## D4 — The read-only tool subset (derived from the local bridge, minus side-effects)

**Decision**: Expose exactly four read tools, mapping to existing read surfaces, with **no presence/heartbeat side-effect** (mobile is a pure lens, not a participant — unlike the local bridge's `narrated` reads which POST a heartbeat):
| Remote tool | Reads | Existing surface |
|---|---|---|
| `list_incidents` | ongoing incidents in the user's tenant the user may see | `IncidentsService.listIncidents(slug)` filtered to open/active + membership |
| `get_incident_status` | one incident's current status/phase + key state | `IncidentsService.getState` + diagnosis live-status projection (`status-widget.ts`) |
| `get_investigation_summary` | the live investigation summary (same as war room) | diagnosis live-status projection + edge `summary` |
| `read_shared_context` | recent timeline / findings / current hypothesis / proposed (propose-only) fixes | `IncidentsService.getTimeline` (optionally `sinceSeq`) projected + attributed |
The **write tools are deliberately excluded**: `post_finding`, `note`, `post_widget`, `upload_artifact`, `propose_action`, `record_activity`, and the presence-mutating `join_war_room` (the local bridge's `buildBridgeTools`). The remote catalog contains only the four read tools; any other tool name is rejected as unknown (SC-003).
**Rationale**: Directly satisfies FR-006 (the exact reads the user asked for) and FR-007 (default-deny writes). The local bridge's `EdgeBridgeClient` read methods (`getBrief`/`getUpdates` = `GET /events`) are already GET-only and side-effect-free; the remote gateway reuses that read semantics without the `narrated` heartbeat wrapper so a phone query leaves no participant footprint.
**Alternatives rejected**: Reuse `buildBridgeTools` as-is — rejected: it couples reads to presence writes and includes the full write set. Expose a generic "run any read endpoint" tool — rejected: too broad a surface, harder to prove read-only (SC-003) and to schema-validate.

## D5 — Mobile OAuth client registration  ✅ RESOLVED (product owner: use DCR)

**Decision (CONFIRMED)**: Support **Dynamic Client Registration (RFC 7591)** so Claude iOS / ChatGPT can **auto-register** — this SUPERSEDES the earlier "pre-registered `landfall-mobile` client" assumption. Concretely: the MCP server advertises OAuth **protected-resource** metadata (RFC 9728) + **authorization-server** metadata (RFC 8414) referencing the existing Keycloak realm, and registration flows through a gateway **DCR proxy** (`POST /mcp/register`) that enforces **SAFE registration policies** before forwarding to Keycloak's OIDC client-registration endpoint: **public client only** (`token_endpoint_auth_method=none`), **PKCE `S256` required**, **redirect-URI restrictions** (https / native custom scheme — no plain http, incl. loopback), and **grant/response-type restrictions** (`authorization_code`(+`refresh_token`) / `code` only). Keycloak is additionally constrained by realm anonymous client-registration policies (trusted-hosts, max-clients, full-scope-disabled, allowed-protocol-mappers) as an independent second layer — Keycloak is **NOT** weakened into allowing arbitrary/unrestricted client creation. A pre-registered `landfall-mobile` public PKCE client remains in the realm export as the safe **fallback/default** for clients that do not perform DCR.
**Rationale**: Claude iOS / ChatGPT discover and register OAuth clients dynamically per the MCP authorization spec; a phone cannot use `landfall-cli`'s loopback-only redirects. DCR removes the need to hand-provision a client per mobile app while the safe-policy gate (pure `enforceSafeRegistration` in `libs/mcp-gateway`, unit-tested offline) + Keycloak realm policies keep the surface locked down (Principle II). Identity stays single-sourced in Keycloak (Principle I); `verifyLandfallToken`'s Keycloak branch is unchanged.
**Alternatives rejected**: Reuse `landfall-cli` (loopback-only) — unusable from mobile. Only a pre-registered client, no DCR — rejected per product-owner decision (mobile clients expect DCR). Enabling unrestricted Keycloak DCR — rejected: the gateway proxy + realm policies constrain every registration.

## D6 — Rate limiting

**Decision**: Reuse `@nestjs/throttler` (already global in core-api at 300 req/60s, and per-route `@Throttle(...)` overrides as in `vetting.controller.ts`). Apply a **tighter per-route/per-identity throttle** to the MCP endpoint, keyed on the authenticated `sub`/session so a single caller cannot exhaust capacity or probe the system (FR-011/SC-007). Throttling returns a standard rate-limit error and never another tenant's data.
**Rationale**: Principle I (reuse the adopted rate limiter) + Principle II (abuse control on a public surface). No new rate-limiting infra.
**Alternatives rejected**: A bespoke limiter — rejected: `@nestjs/throttler` is already adopted and per-route-tunable.

## D7 — Statelessness / no new persistence

**Decision**: MCP sessions are **token-derived and ephemeral** — the gateway holds no server-side session authority beyond what the transport needs per connection; all durable state (incidents, timeline, memberships) stays in the existing Postgres/Redis stores read under RLS. **No new tables.** Session establishment + each tool call emit an **audit** entry via the existing audit interceptor.
**Rationale**: Principle III (stateless, horizontally scalable) + Principle IV (event-sourced reads + immutable audit). Any replica serves any request.
**Alternatives rejected**: A persisted mobile-session table — rejected: unnecessary state, complicates scale/isolation; the token + membership already establish scope.

## Buy-vs-build evidence (Principle I)

| Capability | Decision | Evidence |
|---|---|---|
| Remote MCP transport + MCP authorization discovery | **Adopt** `@modelcontextprotocol/sdk` (Streamable HTTP) | D1 — evolving spec; hand-rolling reinvents an auth/transport standard and risks client-incompat |
| Identity / OAuth | **Reuse** existing Keycloak realm + `verifyLandfallToken` (feature 024) | D3/D5 — same realm, dual-issuer verifier already in `libs/auth`; only a new client object added |
| Tenant isolation | **Reuse** `withTenant('app.tenant_id')` RLS + membership check | D3 — identical to `realtime.gateway.ts authorize()` |
| Rate limiting | **Reuse** `@nestjs/throttler` | D6 — already global in core-api |
| Audit | **Reuse** the existing audit interceptor | D7 |
| Incident read surfaces | **Reuse** `IncidentsService` + diagnosis live-status + edge summary | D2/D4 — no parallel data path |

The only genuinely new code is Landfall-core: the read-only tool catalog + the tool→read-surface mapping + redaction (`libs/mcp-gateway`) and the thin `McpGatewayModule` wiring. Nothing infra-shaped is built.
