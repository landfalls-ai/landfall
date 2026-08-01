> # ⛔ SUPERSEDED BY FEATURE 042 — DO NOT IMPLEMENT THIS
>
> **`specs/042-manager-incident-companion/` replaces this feature in full.** If you
> found 030 first, stop here and read 042 instead.
>
> 030 was specified, built, and merged — and then **never enabled in any
> environment**. `MCP_GATEWAY_ENABLED` defaults to `false`, the module mounts no
> controller when it is false, and the flag has never been set to `true` anywhere.
> `GET /mcp` on live `dev` returned 404.
>
> It could not have worked even if it had been switched on. Its OAuth discovery
> advertises a **Keycloak realm** as the authorization server, and:
>
> - `dev` is deployed deliberately **without Keycloak** (feature 035), on native
>   email+password (feature 037);
> - `envs/prod`, the only environment that would have Keycloak, has never been
>   applied;
> - feature 043 makes Keycloak the identity provider for **Landfall's own
>   personnel only** — a customer organization must never be brokered through it,
>   so a Keycloak-fronted DCR proxy has no customer it can serve.
>
> Two further defects, both found by 042's cross-artifact review:
>
> - `isAllowedRedirectUri` refused **all** plain http including loopback, so
>   Claude desktop and `@modelcontextprotocol/inspector` — which both receive the
>   authorization response on `http://127.0.0.1` — could never have completed a
>   handshake. RFC 8252 §7.3 *recommends* loopback redirection precisely because a
>   loopback address is not remotely reachable.
> - The same function then did `return scheme.length > 0`, accepting **any** other
>   scheme, so a `javascript:` or `data:` redirect target would have registered.
>
> 042 absorbs this code in place (`libs/mcp-gateway/`,
> `apps/core-api/src/mcp-gateway/`), keeps the four read tool names and their
> read-only character, and replaces the authorization design, the identifier
> scheme, and the never-exercised delivery. Because 030 was never enabled, there
> are **no clients and no backward-compatibility obligation**.
>
> Where 030 and 042 disagree, **042 wins**.

# Implementation Plan: Remote MCP Gateway for Mobile Clients (Read-Only Incident Access over OAuth)

**Branch**: `030-mobile-mcp-access` | **Date**: 2026-07-26 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/030-mobile-mcp-access/spec.md`

## Summary

Landfall's `landfall` MCP is today a **local stdio bridge** (`libs/edge-bridge`) an engineer runs on their laptop — it authenticates via OAuth 2.1 + PKCE against the existing Keycloak realm (feature 024), joins an incident, and exposes incident-scoped tools over stdin/stdout. Mobile AI clients (Claude Code iOS, ChatGPT iOS) cannot run a local process, so this feature adds a **hosted, remote MCP endpoint** — a stable URL that a mobile client connects to and authenticates against with OAuth per the MCP authorization spec — exposing a **read-only** subset of incident tools: list ongoing incidents, get an incident's current status, get the live investigation summary, and read the shared incident context. Mobile is a **read-only lens, not a control surface**: no write/state-changing tool is advertised or reachable, and writes are default-deny.

**Transport (buy/adopt):** adopt the official **Model Context Protocol TypeScript SDK's remote transport — Streamable HTTP** (the current MCP spec transport; the older HTTP+SSE transport is noted for client compatibility) rather than the hand-rolled stdio protocol in `libs/edge-bridge/src/mcp.mjs`. The SDK carries the MCP authorization discovery (`WWW-Authenticate` + protected-resource metadata → OAuth) that Claude iOS / ChatGPT need — hand-rolling that surface would be reinventing an evolving spec (Principle I).

**Auth (reuse 024):** reuse `libs/auth` `verifyLandfallToken` (dual-issuer; the mobile path is the Keycloak RS256/JWKS branch) — the same verifier the `SessionAuthGuard` and the realtime gateway already use. **CONFIRMED (product owner): mobile clients auto-register via Dynamic Client Registration (RFC 7591).** The gateway advertises OAuth protected-resource + authorization-server metadata referencing Keycloak and exposes a **safe DCR proxy** (`POST /mcp/register`) that pins public + PKCE-S256 + authorization-code-only + restricted redirect schemes before forwarding to Keycloak's OIDC client-registration endpoint (Keycloak further constrained by realm client-registration policies — never opened to arbitrary client creation). A pre-registered `landfall-mobile` public PKCE client remains the fallback (the `landfall-cli` client is loopback-only and unusable from mobile). This supersedes the plan's earlier "dedicated pre-registered client" assumption (research D5).

**Enforcement (reuse existing single point):** the gateway is a **thin MCP-protocol adapter** whose read tools project from the platform's **existing incident-scoped, tenant-isolated read surfaces** (`IncidentsService.listIncidents`/`getState`/`getTimeline`, the diagnosis live-status projection, and the edge "who's-doing-what" summary), each guarded and run under the `withTenant` RLS path. Where a read surface lacks a per-incident membership check, the gateway reuses the realtime gateway's `authorize()` membership pattern (default-deny) — authorization + tenant-scoping are the central Principle II controls for this new internet-facing surface. Every request is rate-limited (`@nestjs/throttler`) and audited; incident content is returned as untrusted data.

**Placement (flagged decision):** the plan's primary recommendation is to host the remote MCP transport **inside `apps/core-api` as a new `McpGatewayModule`**, maximizing reuse of the authoritative read surfaces, guards, RLS, throttler, and audit as a **single in-process enforcement point** (no second network hop, no duplicated projection logic). The pure MCP tool definitions + read-only tool-mapping live in a new framework-free lib `libs/mcp-gateway` (unit-testable like `libs/edge-consolidation`). **A dedicated public-facing `apps/mcp-gateway` NestJS app is the documented alternative** (better internet-surface isolation / independent scaling, at the cost of a hop to core-api or extracting projection logic) — see research.md D2. **This placement and the mobile-OAuth-client strategy are the two decisions to confirm before implementation.**

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (core-api; new `McpGatewayModule`); **`@modelcontextprotocol/sdk`** (remote Streamable HTTP server transport + MCP authorization — NEW dependency, the only new infra-shaped adopt); `@landfall/auth` (`verifyLandfallToken` dual-issuer verify, `keycloakVerifyInput` JWKS); `@landfall/persistence` (`withTenant` RLS); existing core-api `IncidentsService` + diagnosis live-status projection + `EdgeModule` summary (read surfaces); `@nestjs/throttler` (rate limit); the existing audit interceptor
**Storage**: PostgreSQL event store + projections (read-only here; tenant-isolated via RLS `app.tenant_id`). **No new tables** — the gateway only reads existing projections; sessions are ephemeral (token-derived), not persisted
**Testing**: Jest unit gate tests for the pure `libs/mcp-gateway` (tool catalog is read-only; tool→read-surface mapping; unknown/write tool rejected); core-api Testcontainers integration (mirrors `authz.integration-spec.ts` + the realtime auth tests) — auth/tenant-scoping gate + a test proving no write/state-change tool is reachable remotely (SC-003/SC-004/SC-005)
**Target Platform**: Linux containers (K8s), multiple stateless replicas behind a load balancer; internet-facing endpoint (TLS-terminated at ingress)
**Project Type**: Web application — NestJS backend services + React SPA in one monorepo; this feature is backend + a docs/onboarding surface (no new SPA screen required for the MVP)
**Performance Goals**: Connect + OAuth + read-only session in 100% of valid attempts, 0 local processes (SC-001); returned state matches war-room authoritative state (SC-002)
**Constraints**: 0 write tools reachable (SC-003); 0 cross-tenant leakage (SC-004); 100% authenticated + default-deny (SC-005); 0 secrets in responses/logs (SC-006); rate-limited without cross-tenant leakage (SC-007); 100% audited (SC-008); stateless/horizontally scalable (FR-016)
**Scale/Scope**: Low request volume per user (occasional phone queries); reuses the existing stateless core-api + RLS tenancy + throttler unchanged; the new surface is read-only

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build — Core-Only**: PASS. The one infra-shaped capability introduced — the **remote MCP transport + MCP authorization discovery** — is **adopted** from the official `@modelcontextprotocol/sdk` rather than hand-rolled (the local bridge's bespoke stdio protocol is intentionally NOT extended to a public HTTP/OAuth surface, which would mean reimplementing an evolving auth spec). Identity/OAuth is reused from Keycloak (feature 024); tenant isolation (RLS), rate limiting (`@nestjs/throttler`), audit, and the incident read surfaces are all reused as-is. The only Landfall-core code is the read-only tool catalog + the mapping to existing read surfaces. Buy-vs-build evidence recorded in research.md (D1).
- **II. Security & Multi-Tenant Isolation**: PASS — **and central to this feature, because it exposes a new internet-facing surface.** Controls: (1) **default-deny auth on every tool call** — no valid token ⇒ MCP "authorization required", no data (FR-004/SC-005), via `verifyLandfallToken`; (2) **tenant-scoping** — the session's tenant derives from the authenticated principal + org slug, and every read runs under `withTenant('app.tenant_id')` RLS plus a per-incident membership check (the realtime `authorize()` pattern), giving zero cross-tenant leakage (FR-005/SC-004); (3) **read-only / default-deny writes** — only read tools are advertised; no write path exists over the remote transport (FR-006/FR-007/SC-003); (4) **rate-limited** per session/identity (FR-011/SC-007); (5) **untrusted-content** — all incident text returned as data, never instructions (FR-010); (6) **secrets never returned/logged** (FR-013/SC-006); (7) **audited** session + tool calls (FR-014/SC-008). The verifier does NOT check audience/scope on Keycloak tokens and carries no tenant claim — so tenant-scoping is enforced by the slug→RLS→membership path (documented in research.md D3), not by trusting a token claim.
- **III. Built for Scale & Statelessness**: PASS. The gateway is **stateless** — MCP sessions are token-derived, not server-persisted authority; all durable state stays in the existing Postgres/Redis stores; any replica serves any request behind the load balancer. Reads ride the existing projections; no new synchronous fan-out or single-node assumption.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. Every read is a **projection of the event-sourced incident timeline** (FR-009/FR-018) — the gateway keeps no independent mutable copy; status/summary a mobile user sees is the same authoritative projection the war room sees. Session establishment + each tool call produce **immutable audit entries** (actor/tenant/tool/target/outcome) via the existing audit interceptor (FR-014). Attribution carries display-name/kind provenance, never a raw id (FR-012).
- **V. Human-in-the-Loop**: PASS. Mobile is **read-only** — agents/automation on the phone can observe but cannot act. No state-changing action is exposed; if one is ever added it stays propose-only + human-approval-gated (FR-007). This is the strongest possible human-in-the-loop posture for a new surface: it cannot write at all.
- **VI. Monorepo & NestJS Discipline**: PASS. New pure logic in a monorepo lib (`libs/mcp-gateway`); wiring via a new NestJS `McpGatewayModule` in `apps/core-api` reusing existing Guards (auth), the `@nestjs/throttler` guard, the audit interceptor, and the `withTenant` tenant path. No bespoke framework primitives; the MCP transport is the adopted SDK mounted as an Express handler on the existing Nest HTTP server.
- **VII. Spec-Driven, Test-Backed**: PASS. specify→plan→tasks→analyze→implement; the pure lib gets unit gate tests (catalog is read-only; write/unknown tool rejected; tool→surface mapping), and a Testcontainers integration test proves the **auth/tenant-scoping gate** and that **no write/state-change tool is reachable remotely** (the SC-003/SC-004/SC-005 gates). Contracts (the advertised tools + OAuth discovery + transport endpoints) are published under `contracts/`.

**Result: PASS — no violations, Complexity Tracking not required.** (The two open choices — service placement and the mobile OAuth client — are design decisions recorded in research.md, not constitution deviations.)

## Project Structure

### Documentation (this feature)

```text
specs/030-mobile-mcp-access/
├── plan.md              # This file
├── research.md          # Phase 0 output (transport, placement, auth/tenant, read subset, rate-limit)
├── data-model.md        # Phase 1 output (session/scope + read-tool response shapes as projections; NO new tables)
├── quickstart.md        # Phase 1 output (point Claude iOS / ChatGPT at the URL, OAuth, ask "what's ongoing?")
├── contracts/           # Phase 1 output (read-only tool schemas + OAuth/MCP-auth discovery + HTTP transport endpoints)
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/mcp-gateway/                      # NEW — pure, framework-free (mirrors libs/edge-consolidation)
├── src/
│   ├── types.ts                       # MobileSession/scope, ReadTool, ToolResult, OngoingIncidentView, IncidentStatusView, InvestigationSummaryView
│   ├── tools.ts                       # READ_ONLY_TOOLS catalog: list_incidents / get_incident_status / get_investigation_summary / read_shared_context (+ input schemas)
│   ├── mapping.ts                     # pure map: (tool, args, reader) → ToolResult; rejects any non-catalog / write tool name
│   ├── redact.ts                      # ensure no secret/token/raw-id leaks in a tool result (attribution = displayName/kind)
│   └── index.ts                       # barrel
├── test/                              # Jest unit gate tests (TDD)
├── package.json / project.json / jest.config.ts / tsconfig*.json

apps/core-api/src/mcp-gateway/         # NEW NestJS module — the remote MCP transport + tool dispatch
├── mcp-gateway.controller.ts          #   Streamable HTTP endpoint (SDK transport mounted); OAuth-protected; per-request auth + throttle
├── mcp-gateway.service.ts             #   verify token (verifyLandfallToken) → session scope; dispatch READ_ONLY_TOOLS via libs/mcp-gateway mapping against the read surfaces (withTenant); audit each call
├── incident-reader.ts                 #   thin read-facade over IncidentsService + diagnosis live-status projection + EdgeModule summary (all read-only, membership-checked like realtime authorize())
└── mcp-gateway.module.ts

apps/core-api/src/main.ts              # EXTEND — mount the MCP Streamable HTTP handler (path e.g. /mcp) on the existing Nest/Express server
deploy/docker/keycloak/landfall-realm.json  # EXTEND — add a dedicated public PKCE mobile OAuth client (mobile redirect URIs) — FLAGGED
libs/config/src/config.schema.ts       # EXTEND — MCP_GATEWAY_ENABLED (default off), mobile client id/rate-limit knobs
tsconfig.base.json                     # EXTEND — register "@landfall/mcp-gateway" path alias (alphabetical)

apps/core-api/test/integration/        # NEW — mcp-gateway.integration-spec.ts (Testcontainers):
                                        #   OAuth-gated session → list_incidents (ongoing only, tenant-scoped) →
                                        #   cross-tenant read denied → NO write tool advertised/reachable → expired token denied
EDGE_AGENT_INTEGRATION.md / README.md  # EXTEND — document the remote gateway (§5.2 "reduced-capability read-only mode") + onboarding
```

**Structure Decision**: Web-application layout. Following the repo's established pattern (`libs/*` pure logic + a thin NestJS module), the read-only tool catalog and the tool→read-surface mapping are pure and go in a new framework-free lib `libs/mcp-gateway` (unit-testable in isolation, like `libs/edge-consolidation` / `libs/scribe`). The remote MCP transport (adopted SDK) is mounted by a new **`McpGatewayModule` inside `apps/core-api`** so it reuses the authoritative incident read surfaces, dual-issuer auth, `withTenant` RLS, `@nestjs/throttler`, and the audit interceptor as a single in-process enforcement point — no new deployable service and no new tables. The alternative dedicated `apps/mcp-gateway` app (internet-surface isolation) is evaluated in research.md D2 and flagged for confirmation. The bespoke stdio MCP in `libs/edge-bridge` is left unchanged (it remains the laptop path); the remote gateway is the additive mobile path.

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
