# Tasks: Remote MCP Gateway for Mobile Clients (Read-Only Incident Access over OAuth)

**Feature**: `030-mobile-mcp-access` | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

## Format: `[ID] [P?] [Story] Description`
- **[P]** = parallelizable (different files, no dependency on an incomplete task)
- **[Story]** = US1 (connect via OAuth) / US2 (ask ongoing + status) / US3 (shared context) / US4 (onboarding/discovery)
- Tests requested (Principle VII): pure-lib gate tests + a Testcontainers integration test, **including an auth/tenant-scoping gate test and a test proving no write/state-change tool is reachable remotely**.
- Placement per plan: in-core-api `McpGatewayModule` (primary). ⚑ Two decisions to confirm first (see Notes): service placement (D2) and the mobile OAuth client (D5).

## Path Conventions
- Pure lib: `libs/mcp-gateway/src/*`, tests `libs/mcp-gateway/test/*`
- Backend wiring: `apps/core-api/src/mcp-gateway/*`, bootstrap in `apps/core-api/src/main.ts`
- Auth reuse: `libs/auth/*` (no change); config: `libs/config/src/config.schema.ts`
- Realm: `deploy/docker/keycloak/landfall-realm.json`
- Integration test: `apps/core-api/test/integration/*`
- Docs: `EDGE_AGENT_INTEGRATION.md`, `README.md`

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Scaffold the `libs/mcp-gateway` Nx library (`package.json` `@landfall/mcp-gateway`, `project.json` lint/typecheck/test targets, `tsconfig.json`/`tsconfig.lib.json`/`tsconfig.spec.json`, `jest.config.ts`, `src/index.ts`) mirroring `libs/edge-consolidation`.
- [X] T002 [P] Register `"@landfall/mcp-gateway": ["libs/mcp-gateway/src/index.ts"]` in the workspace `tsconfig.base.json` `paths` (alphabetical) so core-api can import it.
- [X] T003 [P] Add the `@modelcontextprotocol/sdk` dependency (remote Streamable HTTP server transport) to the workspace and record the pinned version (Principle I adopt; research D1).
- [X] T004 [P] Add config knobs in `libs/config/src/config.schema.ts` + `app-config.service.ts`: `MCP_GATEWAY_ENABLED` (default `false`), `MCP_MOBILE_CLIENT_ID` (default `landfall-mobile`), and an MCP rate-limit override (default tighter than global).

## Phase 2: Foundational (Blocking Prerequisites)

- [X] T005 Define `libs/mcp-gateway/src/types.ts`: `ParticipantKind`, `IncidentLifecycle`, `ReadToolName`, `MobileSessionScope`, `RemoteEndpointDescriptor`, `OngoingIncidentView`, `IncidentStatusView`, `InvestigationSummaryView`, `SharedContextView` (`ContextEvent`/`ProposedFixView`), `ReadTool`, `ToolResult`, `IncidentReader`. Attribution via display name/kind (reuse `@landfall/edge-consolidation` shapes) — no raw id.
- [X] T006 Define `libs/mcp-gateway/src/tools.ts`: the `READ_ONLY_TOOLS` catalog (exactly the four tool descriptors + input schemas per contracts §3) and `isReadOnlyTool(name)` (true only for the four).
- [X] T007 Export the public surface in `libs/mcp-gateway/src/index.ts` per contracts/mcp-gateway.md §4.

## Phase 3: User Story 1 - Connect a mobile MCP client via OAuth (Priority: P1) 🎯 MVP

**Goal**: A mobile MCP client points at the hosted URL, discovers + completes OAuth against the existing identity, and gets a read-only, tenant-scoped session advertising only the four read tools — no local process.

### Tests for User Story 1 ⚠️ (write first, must fail)
- [X] T008 [P] [US1] `libs/mcp-gateway/test/tools.spec.ts`: `READ_ONLY_TOOLS` has exactly `list_incidents`/`get_incident_status`/`get_investigation_summary`/`read_shared_context`; `isReadOnlyTool` returns `false` for `post_finding`/`note`/`post_widget`/`upload_artifact`/`propose_action`/`record_activity`/`join_war_room` and any unknown name (SC-003 catalog gate).
- [X] T009 [P] [US1] `apps/core-api/test/integration/mcp-gateway.integration-spec.ts` (Testcontainers) — **auth gate (SC-005)**: a `tools/list`/`tools/call` with no/expired/invalid bearer token → `401` + `WWW-Authenticate` (authorization required), **0** incident data; a valid Keycloak PKCE token → session established, `tools/list` returns exactly the four read tools.

### Implementation for User Story 1
- [X] T010 [US1] **DCR (RFC 7591), product-owner-confirmed — supersedes the pre-registered-client-only plan.** Added to `deploy/docker/keycloak/landfall-realm.json`: (a) the fallback public PKCE `landfall-mobile` client (S256, mobile redirect URIs, scopes `openid email profile`), and (b) SAFE anonymous client-registration policy `components` (trusted-hosts, max-clients, full-scope-disabled, allowed-protocol-mappers). The primary path is DCR via the gateway's safe proxy (`POST /mcp/register` — pins public + PKCE-S256 + authorization-code-only + restricted redirect schemes, then forwards to Keycloak) implemented in `libs/mcp-gateway/src/oauth.ts` (`enforceSafeRegistration`, `build*Metadata`) + `mcp-gateway.service.ts`/`controller.ts`. Keycloak is NOT opened to arbitrary client creation (research D5, RESOLVED).
- [X] T011 [US1] Scaffold `apps/core-api/src/mcp-gateway/` (`mcp-gateway.module.ts`, `mcp-gateway.controller.ts`, `mcp-gateway.service.ts`); register in the core-api app module; mount only when `MCP_GATEWAY_ENABLED`.
- [X] T012 [US1] Implement the remote transport + OAuth discovery in `mcp-gateway.controller.ts`: mount the adopted SDK Streamable HTTP handler at `POST/GET /o/:slug/mcp`; serve `GET /.well-known/oauth-protected-resource` pointing at the Keycloak realm (contracts §2); return `401` + `WWW-Authenticate` on missing/invalid token (default-deny).
- [X] T013 [US1] Implement session auth + scope in `mcp-gateway.service.ts`: verify the bearer via `verifyLandfallToken` (Keycloak branch) reusing `keycloakVerifyInput`; resolve `MobileSessionScope` (slug→tenant under `withTenant` + active `membership` → `authorizedIncidentIds`, the `realtime.gateway.ts authorize()` pattern; tenant is NOT taken from a token claim — research D3); apply the `@nestjs/throttler` per-route override (research D6); audit session establishment.

**Checkpoint**: A mobile client can connect, OAuth in, and see only the four read tools; unauthenticated/expired calls are denied.

## Phase 4: User Story 2 - Ask about ongoing incidents + status from mobile (Priority: P1)

**Goal**: From an authenticated session, `list_incidents` (ongoing, tenant-scoped), `get_incident_status`, and `get_investigation_summary` return the current, authoritative state — and no write/cross-tenant path is reachable.

### Tests for User Story 2 ⚠️
- [X] T014 [P] [US2] `libs/mcp-gateway/test/mapping.spec.ts` — **no-write-reachable gate (SC-003)**: `dispatchTool` for any write/unknown name returns an unknown-tool error and **never calls the reader**; **tenant-scope gate (SC-004)**: `dispatchTool` for an `incidentId ∉ scope.authorizedIncidentIds` returns forbidden/not-found and never calls the reader; `list_incidents` maps only `lifecycle==='open'` + authorized, empty ⇒ `{ incidents: [] }` (FR-008/FR-017).
- [X] T015 [P] [US2] `libs/mcp-gateway/test/redact.spec.ts`: `redact` output contains no token/secret field and no raw id; attributed fields are display name/kind (SC-006).
- [X] T016 [US2] Extend `apps/core-api/test/integration/mcp-gateway.integration-spec.ts` — **tenant-scoping gate (SC-004)**: user in tenant A calling `get_incident_status`/`read_shared_context` with a tenant-B `incidentId` (incl. crafted ids) → denied, **0** leakage; `list_incidents` never lists tenant B; **no-write gate**: a `tools/call` for `propose_action`/`join_war_room` → unknown-tool error, incident timeline unchanged (SC-003); each call is audited (SC-008).

### Implementation for User Story 2
- [X] T017 [US2] Implement `libs/mcp-gateway/src/mapping.ts` `dispatchTool(name, args, scope, reader)` (pure): reject any name ∉ `READ_ONLY_TOOLS` before touching the reader; validate args vs inputSchema; enforce `incidentId ∈ scope.authorizedIncidentIds`; wrap via `redact` → `ToolResult`. And `libs/mcp-gateway/src/redact.ts`.
- [X] T018 [US2] Implement `apps/core-api/src/mcp-gateway/incident-reader.ts` `IncidentReader`: `listOngoing` (via `IncidentsService.listIncidents(slug)` filtered to open + authorized), `status` (via `getState` + diagnosis live-status projection `status-widget.ts`), `summary` (live-status + edge `summary`) — all read-only, all under `withTenant`, each membership-checked. (T019 adds `sharedContext`.)
- [X] T019 [US2] Wire `mcp-gateway.service.ts` `tools/call` dispatch → `dispatchTool(name, args, scope, incidentReader)`; audit each tool call (actor/tenant/tool/target/outcome, no secrets).

**Checkpoint**: A phone user gets the ongoing list, an incident's status, and the live summary — current, tenant-scoped, read-only; writes and cross-tenant reads are provably unreachable.

## Phase 5: User Story 3 - Access the shared investigation context (Priority: P2)

**Goal**: `read_shared_context` returns recent timeline / findings / current hypothesis / proposed (propose-only) fixes — read-only, attributed, injection-safe.

### Tests for User Story 3 ⚠️
- [X] T020 [P] [US3] `libs/mcp-gateway/test/mapping.spec.ts` (extend): `read_shared_context` maps timeline→`ContextEvent[]`/findings/hypothesis/`proposedFixes`; `proposedFixes[].status` is only `proposed`/`awaiting-approval` (never approved/executed — FR-007); `who`/`proposedBy` are display names/kind (FR-012); `text`/`description` passed through as untrusted data (FR-010).

### Implementation for User Story 3
- [X] T021 [US3] Add `IncidentReader.sharedContext(scope, incidentId, sinceSeq?)` in `incident-reader.ts` via `IncidentsService.getTimeline` (optional `sinceSeq`), projecting to `SharedContextView` with attribution; propose-only fixes carry a non-executable status.
- [X] T022 [US3] Confirm `dispatchTool` routes `read_shared_context` (mapping.ts) and the integration spec covers a shared-context read with attribution + a propose-only fix shown as not-approvable.

**Checkpoint**: A phone user can read the same shared context the war room sees, read-only and attributed.

## Phase 6: User Story 4 - Discover the server URL and connect (onboarding) (Priority: P3)

**Goal**: A first-time mobile user can find the per-tenant URL + connection steps and reach a read-only session without a local process.

### Implementation for User Story 4
- [X] T023 [P] [US4] Document the remote gateway in `EDGE_AGENT_INTEGRATION.md` as the §5.2 "reduced-capability, read-only remote mode": the per-tenant URL `https://<host>/o/<slug>/mcp`, OAuth (no local process), and the four read tools.
- [X] T024 [P] [US4] Add onboarding steps to `README.md` (and/or a discoverable in-app/docs surface): install/point Claude iOS & ChatGPT iOS at the URL, authenticate, ask "what incidents are ongoing?" (FR-015); note two tenants each reach their own scope.

**Checkpoint**: Onboarding docs let a new user self-serve a working read-only session.

## Phase 7: Polish & Cross-Cutting

- [X] T025 [P] Verify the health/metrics/trace surface covers the new endpoint (reuse `@nestjs/terminus` health + the audit interceptor); confirm `MCP_GATEWAY_ENABLED=false` leaves the endpoint unmounted (safe default).
- [X] T026 [P] Run `pnpm nx test mcp-gateway` + the integration spec + `pnpm lint`/`typecheck`; run `quickstart.md` security gates (no-write reachable, cross-tenant denied, expired-token denied); mark tasks complete.

---

## Dependencies & order
- Setup (T001–T004) → Foundational (T005–T007) → US1 (T008–T013) → US2 (T014–T019) → US3 (T020–T022) → US4 (T023–T024) → Polish (T025–T026).
- **US1 is the MVP** and independently testable (connect + OAuth + read-only tool list; the auth gate). US2 depends on the US1 session + `dispatchTool`/`IncidentReader`. US3 extends the reader/mapping from US2. US4 is docs-only and depends on the URL/flow (US1) existing.
- The two ⚑ decisions (T010 realm client / research D5; placement / research D2) should be confirmed before T010–T012.

## Parallel opportunities
- T002/T003/T004 ∥ after T001. Test files T008, T014/T015, T020 are `[P]` among themselves. Docs T023/T024 ∥. T025 ∥ in polish.

## MVP scope
US1 (through T013) delivers an OAuth-gated, tenant-scoped, **read-only** remote MCP session advertising only the four read tools (the auth gate proven). US2 makes the ongoing-incidents + status reads real and proves no write/cross-tenant path is reachable (the core safety gates, SC-003/SC-004). US3 adds the full shared context; US4 adds self-serve onboarding.

## Notes / flagged decisions (confirm before implementation)
- **Service placement (research D2)**: primary = in-core-api `McpGatewayModule` (maximal reuse, single enforcement point); alternative = a dedicated public-facing `apps/mcp-gateway` app (surface isolation, extra hop or extracted projections). Tasks assume in-core-api; a switch to a dedicated app changes the wiring tasks (T011–T013, T018–T019) but not the pure lib.
- **Mobile OAuth client (research D5)**: ✅ RESOLVED (product owner) — **Dynamic Client Registration (RFC 7591)** is the confirmed primary path (auto-register from Claude iOS / ChatGPT), implemented via the gateway's safe DCR proxy + Keycloak realm client-registration policies (public + PKCE-S256 + authorization-code-only + restricted redirect schemes; Keycloak never opened to arbitrary client creation). A pre-registered `landfall-mobile` public PKCE client remains the fallback for non-DCR clients. This added the OAuth-metadata + DCR surface (`libs/mcp-gateway/src/oauth.ts`, `/mcp/register`, `/.well-known/*`).
- **Verifier scope note (research D3)**: `verifyLandfallToken` does not check `aud`/`scp` and carries no tenant claim; all authorization is the membership/RLS check. If a `mcp:read` scope is later wanted, that is an additive verifier change, out of scope here.
