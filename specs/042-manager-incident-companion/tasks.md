---

description: "Task list for feature 042 — Manager Incident Companion"
---

# Tasks: Manager Incident Companion (Hosted MCP for Claude Mobile / Claude Desktop / ChatGPT Mobile)

**Input**: Design documents from `/specs/042-manager-incident-companion/`
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/`

**Tests**: Included. This feature exposes a public authentication surface and makes truthfulness claims that are only meaningful if they are tested, so the safety invariants in `contracts/` are written as tests **first**.

**Organization**: Grouped by user story. Each story is independently completable and testable, with the exception noted below.

## ⚠️ The one cross-story rule

**US5 (live enablement and verification) is a release gate for every other story.** A story whose code is merged but never exercised against the live endpoint is exactly what feature 030 delivered. No story is Done until US5's evidence exists for it. US5's tasks are sequenced last only because they need something to verify — not because they are optional.

## Format: `[ID] [P?] [Story] Description`

- **[P]** — can run in parallel (different files, no dependency)
- **[Story]** — US1…US6, or `FND` (foundational), `SET` (setup), `POL` (polish)
- Paths are repository-relative

---

## Phase 1: Setup

- [x] T001 [SET] Add a **superseded-by-042 banner** to the top of `specs/030-mobile-mcp-access/spec.md` and `specs/030-mobile-mcp-access/plan.md`, stating that 030 was merged but never enabled in any environment, that its authorization design cannot run without Keycloak, and that `specs/042-manager-incident-companion/` supersedes it. Anyone who finds 030 first must not implement it.
- [x] T002 [SET] Update `CLAUDE.md`'s **Active plan** pointer to `specs/042-manager-incident-companion/plan.md`, and move the previous entry to Prior plan.
- [x] T003 [P] [SET] In `libs/mcp-gateway/src/`, rename `oauth.ts` → `registration-policy.ts`, keeping `enforceSafeRegistration` + `SAFE_DCR_POLICY` **unchanged in substance** and **deleting** `buildProtectedResourceMetadata` and `buildAuthorizationServerMetadata` (the SDK generates metadata now — research D1). Update `index.ts` and `test/oauth.spec.ts` → `test/registration-policy.spec.ts`.
- [x] T004 [P] [SET] Delete `apps/core-api/src/mcp-gateway/mcp-sdk.d.ts` if the SDK's own types now resolve; otherwise extend it to cover `server/auth/*`. No new package is added — `@modelcontextprotocol/sdk@1.29.0` is already a core-api dependency.

---

## Phase 2: Foundational (blocking — no user story can start until this is done)

### Configuration and secrets

- [x] T005 [FND] Add to `libs/config/src/config.schema.ts`: `MCP_TOKEN_SECRET` (no default), `MCP_ACCESS_TOKEN_TTL` (1800), `MCP_REFRESH_TOKEN_TTL` (30 d), `MCP_DCR_ENABLED` (`true`), `MCP_DCR_MAX_CLIENTS` (500), `MCP_CHATGPT_COMPAT` (`false`). Keep `MCP_GATEWAY_ENABLED` default `false`. Keep `MCP_MOBILE_CLIENT_ID` — it becomes the **pre-registered client id** used when `MCP_DCR_ENABLED=false` (research D4), so it is no longer a Keycloak client reference; update its comment accordingly.
- [x] T006 [FND] Extend `libs/config/src/app-config.service.ts`'s `mcpGateway` getter with the new values, and **fail startup** when the gateway is enabled and `MCP_TOKEN_SECRET` is absent **or equal to `AUTH_SESSION_SECRET`**. This check is the enforcement of the credential-family separation (contracts/oauth.md §5), not a nicety — write a unit test for both failure modes.

### Persistence

- [x] T007 [FND] Add `McpOAuthClient`, `McpAuthorizationCode`, `McpGrant` to `libs/persistence/prisma/schema.prisma` exactly per `data-model.md` §1–§3, including the unique index on `codeHash`, the index on `McpGrant(userId)` for the connected-assistants list, and an RLS policy on `McpGrant` keyed on `tenantId`.
- [x] T008 [FND] Create migration `libs/persistence/prisma/migrations/0018_mcp_oauth` and run `pnpm nx run persistence:db:generate`.

### The credential family

- [x] T009 [P] [FND] **Test first** — `libs/auth/test/mcp-token.spec.ts`: a connector token verifies under `verifyMcpAccessToken`; the **same token is rejected by `verifyLandfallToken`**; a session token is rejected by `verifyMcpAccessToken`; a token signed with `AUTH_SESSION_SECRET` but carrying `aud=landfall-mcp` is rejected; wrong `resource` is rejected; expired is rejected. (SC-010)
- [x] T010 [FND] Implement `libs/auth/src/mcp-token.ts` — `verifyMcpAccessToken(token, { secret, expectedResource })` returning `{ sub, tenantId, grantId, scopes, resource }`, algorithm-pinned HS256, audience-pinned `landfall-mcp`, mirroring `token-verifier.ts`'s per-issuer pinning discipline. Export from `libs/auth/src/index.ts`. **Do not teach `verifyLandfallToken` about the new audience** — the two families stay separate by key *and* by audience.

### Pure types and the write gate

- [x] T011 [P] [FND] **Test first** — `libs/mcp-gateway/test/tools.spec.ts`: the catalog contains exactly the six reads; `acknowledge_incident` appears only when the scope set contains `mcp:ack`; every write-capable name from the local bridge (`post_finding`, `note`, `post_widget`, `upload_artifact`, `propose_action`, `record_activity`, `join_war_room`) is refused by name; every capability declares a `requiredScope`. (SC-007, contracts/mcp-capabilities.md invariants 1–3, 9)
- [x] T012 [FND] Rewrite `libs/mcp-gateway/src/types.ts` per `data-model.md` §4–§9: `incidentId: string` (raw UUID) is **gone**; add `IncidentRef`, `Confidence`, `ConfidenceBasis`, `ManagerBriefView`, `PendingDecisionView`, `SessionScope` (with `scopes`, `grantId`, `incidentScope`).
- [x] T013 [FND] Extend `libs/mcp-gateway/src/tools.ts` to the seven-capability catalog with per-capability `requiredScope`, and split the gate into `isKnownTool` + `isReadOnlyTool` so the write gate stays one testable predicate. Every argument schema uses `incident` (human-readable), never an id.
- [x] T014 [P] [FND] **Test first** — `libs/mcp-gateway/test/redact.spec.ts`: a serialized result containing a UUID-shaped string **fails**; token-shaped strings fail; a clean result passes. (SC-013, SC-014)
- [x] T015 [FND] Strengthen `libs/mcp-gateway/src/redact.ts` with the UUID-shaped-string assertion applied to every serialized tool result.

### Module scaffolding

- [x] T016 [FND] Extend `apps/core-api/src/mcp-gateway/mcp-gateway.module.ts` to register the new providers, keeping the **default-OFF `register()` gate exactly as it is** (FR-039) and adding a module test that nothing is mounted when disabled.

**Checkpoint**: schema, config, the credential family, and the capability gate exist. User stories can begin.

---

## Phase 3: User Story 1 — Connect without an enterprise identity provider (P1) 🎯 MVP

**Goal**: A manager in an organization with no IdP adds the connector URL, signs in with email and password, approves on a Landfall screen, and reaches a working read-only session.

**Independent Test**: MCP Inspector against a locally-running core-api with no Keycloak: discovery → DCR → authorize → consent → token → `tools/list` returns exactly the read capabilities.

### Tests for US1 ⚠️ write first, ensure they fail

- [x] T017 [P] [US1] `libs/mcp-gateway/test/registration-policy.spec.ts` — extend 030's kept tests: confidential client refused; implicit/password/client-credentials grants refused; non-`code` response types refused; `client_name` sanitized and capped; grants/response types **pinned** regardless of request. **Plus the corrected redirect rule** (research D4, contracts/oauth.md §3): `https` allowed; **`http://127.0.0.1:*`, `http://[::1]:*`, `http://localhost:*` ALLOWED** (030 refused these, which would have made Claude desktop and the conformance tool unusable); every other `http` host refused; reverse-DNS custom schemes allowed; `javascript:`/`data:`/`file:`/`blob:`/`vbscript:` refused (030 accepted them). Both the positive and negative halves are tested. (FR-006)
- [x] T018 [P] [US1] `apps/core-api/test/integration/mcp-oauth.integration-spec.ts` (Testcontainers) — the full flow with **no Keycloak configured**: register → authorize → consent as a native-password user → token → authenticated `tools/list`. (FR-003, SC-001)
- [x] T019 [P] [US1] Same spec — refusal cases: no credential → 401 + `WWW-Authenticate`; expired → 401; **a session token presented to the connector → 401** (SC-010); a token for org A at org B → 401 **byte-identical to an unknown org** (FR-011, SC-009, SC-011).
- [x] T020 [P] [US1] Same spec — revocation: revoke a grant → the next request fails within seconds (SC-012); refresh-token **reuse revokes the whole grant** and writes an audit record (FR-013).
- [x] T021 [P] [US1] Same spec — registration limits: at `MCP_DCR_MAX_CLIENTS` registration **fails closed**; with `MCP_DCR_ENABLED=false` the endpoint refuses. (FR-007)

### Implementation for US1

- [x] T022 [US1] `apps/core-api/src/mcp-gateway/oauth-clients.store.ts` — implement `OAuthRegisteredClientsStore` over `McpOAuthClient`, running `enforceSafeRegistration` (with T017's corrected redirect rule) **before** persisting, enforcing the cap and the `MCP_DCR_ENABLED` flag, and sanitizing `client_name`. (FR-006, FR-007)
- [x] T022a [US1] Sweep **unused registrations**: a `McpOAuthClient` never used to complete an authorization is deleted after 30 days, and expired/consumed `McpAuthorizationCode` rows are swept. Reuse the repository's existing scheduled-task pattern; write a unit test for the selection predicate so a client in active use is never swept. (FR-007)
- [x] T023 [US1] `apps/core-api/src/mcp-gateway/mcp-token.service.ts` — mint/verify/rotate/revoke: 30-minute HS256 access tokens under `MCP_TOKEN_SECRET` with `aud=landfall-mcp` and `{tid, gid, scope, resource}`; opaque refresh tokens stored as SHA-256 hashes, **rotated every use**, with reuse detection revoking the grant. (FR-013, contracts/oauth.md §5)
- [x] T024 [US1] `apps/core-api/src/mcp-gateway/oauth-provider.ts` — implement `OAuthServerProvider`: `authorize()` **302s to the SPA consent route** with a signed short-lived envelope and authenticates nobody; `challengeForAuthorizationCode`, `exchangeAuthorizationCode` (single-use via a conditional update on `consumedAt IS NULL`), `exchangeRefreshToken`, `verifyAccessToken`, `revokeToken`. (FR-004, FR-005, research D2)
- [x] T025 [US1] Rewrite `apps/core-api/src/mcp-gateway/mcp-gateway.controller.ts`: mount `mcpAuthRouter({ provider, issuerUrl: PUBLIC_BASE_URL, scopesSupported: ['mcp:read','mcp:ack'], resourceServerUrl })`; **delete** the hand-rolled `.well-known` routes and the Keycloak DCR proxy; keep the transport route, now behind `requireBearerAuth`; add `POST /mcp/authorize/decision` (session-guarded).
- [x] T026 [US1] Rewrite the auth half of `apps/core-api/src/mcp-gateway/mcp-gateway.service.ts`: `resolveScope` now verifies a **connector** token only (no session tokens, no Keycloak tokens), checks the grant is live, cross-checks the grant's tenant against the org resolved from the path, and re-reads active membership under `withTenant` **with an explicit tenant filter**. Keep the dispatch half. **Remove** the whole-tenant `incident.findMany` (research D16.2).
- [x] T027 [US1] `apps/web/src/pages/ConnectAssistantPage.tsx` — the consent screen: `client_name` rendered as **explicitly unverified**, redirect host shown, organization shown, scopes itemised, `mcp:ack` checkbox **default unchecked**, Approve/Decline. Requires a logged-in session; falls through to the app's normal sign-in and returns. (FR-005)
- [x] T028 [US1] `apps/web/src/app/routes.ts` — add the `?connectAssistant=1` route and its `href` builder, following the existing query-param convention.
- [x] T029 [P] [US1] `apps/web/src/features/settings/ConnectedAssistants.tsx` + a session-guarded `GET /me/assistants` and `DELETE /me/assistants/{grantId}` in `apps/core-api/src/mcp-gateway/assistants.controller.ts` — list grants (client name **shown as self-declared**, organization, scopes, last used) and revoke. Also surfaces the connector URL with a copy button (FR-012, FR-046).
- [x] T030 [US1] Audit records for connection established, consent granted/declined, revocation, **and every capability invocation** (actor, organization, capability, target, outcome), via the existing `AuditService`, carrying **no** token material. 030's per-invocation audit in `mcp-gateway.service.ts` is kept through the rewrite — verify it survives. (FR-042, FR-014, SC-015)
- [x] T030a [US1] Apply the **per-identity throttle** to the transport route: keep `mcp-throttle.guard.ts`, key it on the token `sub`, and drive its limit from `MCP_GATEWAY_RATE_LIMIT`. Add an integration assertion that a burst from one identity is throttled and that throttling returns no incident data. This is the second of the three rate-limiting layers; the Caddy layer is T057 and the registration layer is the SDK's own. (FR-041, SC-007-adjacent)
- [x] T030b [P] [US1] **Statelessness check** (FR-044): an integration assertion that two independent service instances sharing the database both accept the same connector token and serve the same request — no in-process session authority. Cheap to write now, expensive to discover later.

**Checkpoint**: a manager can connect and list capabilities in an environment with no IdP. This is the MVP.

---

## Phase 4: User Story 2 — The manager brief (P1) 🎯 the hero

**Goal**: `get_manager_brief` returns a role-appropriate, honestly-classified brief.

**Independent Test**: against a seeded incident with an uncorroborated hypothesis, a flagged-wrong claim, and a proposal awaiting approval, the brief answers all seven manager questions, isolates the hypothesis, omits the flagged claim, and produces a stakeholder paragraph containing no working theory.

### Tests for US2 ⚠️ write first

- [x] T031 [P] [US2] `libs/mcp-gateway/test/confidence.spec.ts` — recorded facts classify `established` without corroboration; an admitted claim classifies `established`; a staged claim classifies `working-theory` carrying 034's `shortfall.text`; an agent-only claim above `observation` classifies `working-theory`. (FR-018, FR-022)
- [x] T032 [P] [US2] Same spec — **gate-off degradation**: with `gateEnabled=false`, **no** element has `basis: 'admitted-claim'`, everything claim-shaped becomes `working-theory` with `basis: 'gate-disabled'`, and `confidenceNote` says the gate is off. This must be an **explicit branch**, not the filter's natural pass-through. (FR-021, SC-005)
- [x] T033 [P] [US2] `libs/mcp-gateway/test/brief.spec.ts` — every `working-theory` element appears **only** inside `workingTheories`; no substring of `stakeholderUpdate` originates from a working theory; quarantined content appears nowhere. (FR-019, FR-020, SC-004)
- [x] T034 [P] [US2] Same spec — **determinism**: identical input yields a byte-identical view across repeated calls, and no model client is constructed. (FR-024, SC-006)
- [x] T035 [P] [US2] Same spec — `unknowns` is populated by question when a field has no established answer, rather than the field being omitted (FR-023); a brand-new incident with almost no events still returns a brief (edge case); a closed incident returns an honest final brief with duration and resolution (FR-027); `coverage` always states the window and flags truncation (FR-026).
- [x] T036 [P] [US2] Same spec — the brief contains no stack trace, log line, query text, metric expression, or hash, verified against a seeded incident whose timeline contains all of them. (FR-016)

### Implementation for US2

- [x] T037 [US2] `libs/mcp-gateway/src/confidence.ts` — the pure three-way classifier with the recorded-fact carve-out and the explicit gate-off branch, consuming `libs/vetting`'s `projectClaims`/`decideAdmission` results and `quarantinedSeqSet`. (research D8)
- [x] T038 [US2] `libs/mcp-gateway/src/brief.ts` — the deterministic `ManagerBriefView` projection with fixed sentence templates, assembled **field by field from named sources** (allow-list, never a filtered blob), including `stakeholderUpdate`, `unknowns`, `confidenceNote`, `coverage`, `presentationRules`. (contracts/manager-brief.md)
- [x] T039 [US2] `apps/core-api/src/mcp-gateway/manager-brief.service.ts` — wire the projection to the real sources: incident state, `libs/vetting` claims + quarantine, `libs/edge-consolidation` `projectActivitySummary`, `libs/oncall` `projectRoster`/`joinStates`, `libs/dual-track` tracks. **One bounded timeline read per request** (fixes research D16.3).
- [x] T040 [US2] Extend `apps/core-api/src/mcp-gateway/incident-reader.ts` with the manager projections and the bounded read; replace every `incidentId` in its outputs with `IncidentRef` (fixes research D16.1).
- [x] T041 [US2] Dispatch `get_manager_brief` in `libs/mcp-gateway/src/mapping.ts`, and set the standing MCP `instructions` + per-result `presentationRules` text from `contracts/mcp-capabilities.md`. (FR-025, FR-045)
- [x] T041a [P] [US2] Write the advertised **descriptions** for `get_manager_brief` and `get_investigation_summary` so an assistant reliably picks the right one — the manager brief says "prefer this when the person asking is not debugging", the investigation summary says it is engineer-facing. Add a test asserting both descriptions exist, differ, and each names its audience: this is the whole mechanism by which FR-017 ("the two are distinct and neither replaces the other") is enforced at runtime. (FR-017)
- [x] T042 [US2] Update `read_shared_context` to exclude quarantined items unconditionally and to label each claim-shaped row with its confidence — 030 did neither. (FR-020)
- [x] T043 [P] [US2] `apps/core-api/test/integration/mcp-gateway.integration-spec.ts` — end-to-end brief against a seeded incident carrying an uncorroborated hypothesis, a quarantined claim, and a pending proposal. (SC-003, SC-004)

**Checkpoint**: the hero capability works and is honest.

---

## Phase 5: User Story 3 — Decisions and ownership (P2)

**Goal**: `list_open_decisions` tells a manager what is blocked on a human and who is engaged.

**Independent Test**: an incident with a proposal on each remediation track and a paged-but-not-joined on-call responder returns both tracks separately and distinguishes engaged from expected.

### Tests for US3 ⚠️ write first

- [x] T044 [P] [US3] `libs/mcp-gateway/test/decisions.spec.ts` — each remediation track is listed separately with its own state (FR-028); `state` is **always** `awaiting-approval` and `actionableIn` **always** `war-room`; nothing pending yields an explicit note rather than an empty array alone.
- [x] T045 [P] [US3] Same spec — ownership distinguishes engaged from expected-not-joined; every participant is a display name plus kind and **no raw identifier appears**. (FR-029, SC-013)

### Implementation for US3

- [x] T046 [US3] `PendingDecisionView` projection in `libs/mcp-gateway/src/brief.ts` (shared with the brief's `pendingDecisions`), over `libs/dual-track`.
- [x] T047 [US3] Ownership projection over `projectActivitySummary` + `projectRoster`/`joinStates`, shared with the brief's `ownership`.
- [x] T048 [US3] Advertise and dispatch `list_open_decisions`.

**Checkpoint**: a manager can see what to unblock.

---

## Phase 6: User Story 4 — Scoping to one incident (P2)

**Goal**: incidents are named the way a human names them, and ambiguity is never guessed.

**Independent Test**: several ongoing incidents; resolve by display id, by number, by title phrase; an ambiguous term returns a disambiguation list; an incident-scoped connection reaches exactly one incident.

### Tests for US4 ⚠️ write first

- [x] T049 [P] [US4] `libs/mcp-gateway/test/incident-ref.spec.ts` — exact display id (case-insensitive, whitespace-collapsed); bare number; title substring with ongoing preferred; **many matches → disambiguation list, never a guess** (SC-018); no match → an answer identical whether or not it exists elsewhere (FR-011).
- [x] T050 [P] [US4] Same spec — omitted reference: one ongoing → used, and the response states which; several → the ongoing list and a request to choose; none → an explicit "nothing ongoing" (FR-032, FR-034).
- [x] T051 [P] [US4] `apps/core-api/test/integration/mcp-gateway.integration-spec.ts` — an incident-scoped grant reaches its incident and is **refused** for another in the same organization (FR-033); resolution never crosses an organization (SC-009).

### Implementation for US4

- [x] T052 [US4] `libs/mcp-gateway/src/incident-ref.ts` — pure parsing and candidate ranking; the disambiguation result shape.
- [x] T053 [US4] Resolution in `incident-reader.ts` via a **targeted, indexed** lookup within the tenant (`@@unique([tenantId, number])`), with an explicit tenant filter — not a pre-loaded visibility list.
- [x] T054 [US4] The incident-scoped resource route `/o/{slug}/i/{number}/mcp`, its protected-resource metadata, and `resource`-parameter binding so a token is refused at any other resource URL. (FR-033, research D10)
- [x] T055 [P] [US4] `apps/web/src/features/warroom/ConnectAssistantAction.tsx` — a war-room action producing the incident-scoped connector link, reusing 037's share ergonomics (not its token).
- [x] T056 [US4] Sweep every response shape for `incident` display ids; add the CI assertion that no UUID-shaped string appears in any serialized result. (FR-030, SC-013)

**Checkpoint**: a manager can point at one incident, by name or by link.

---

## Phase 7: User Story 5 — Live enablement and multi-client verification (P2) 🔴 release gate

**Goal**: the connector is switched on in the live environment and proven from three real clients. **This is the story feature 030 did not have.**

**Independent Test**: the endpoint answers over the public internet; each client connects; the 8-case refusal battery passes against live.

- [x] T057 [US5] Extend `deploy/aws/modules/app_instance/templates/Caddyfile.tftpl` with a dedicated rate-limit zone and route block for `/o/*/mcp`, `/mcp/*`, `/.well-known/oauth*`, tighter than the 60 req/10 s API zone (research D12, mirroring 036's sandbox host pattern).
- [x] T058 [US5] Add the `MCP_*` parameters to `deploy/aws/envs/dev/main.tf`'s env map; generate `MCP_TOKEN_SECRET` into dev SSM as a `SecureString`, **distinct from `AUTH_SESSION_SECRET`**.
- [ ] T059 [US5] Apply migration `0018_mcp_oauth` to dev; verify `PUBLIC_BASE_URL` is `https://api-dev.landfalls.ai` **before** enabling, since every metadata document is built from it.
  - ⛔ **BLOCKED — needs AWS credentials. Migration renumbered to `0021_mcp_oauth` (0018–0020 were taken by 043/037) and verified by applying 0001→0021 in order to a clean database locally.**
- [ ] T060 [US5] Set `MCP_GATEWAY_ENABLED=true` on dev, `terraform apply`, redeploy core-api. **Then confirm by observation**: `/.well-known/oauth-authorization-server` returns `issuer: https://api-dev.landfalls.ai` (a Keycloak URL here means the old path is live), and `/o/{slug}/mcp` returns 401 + `WWW-Authenticate` rather than 404. (FR-040, SC-016)
  - ⛔ **BLOCKED — needs `terraform apply` on live dev. Terraform + Caddy changes are written (T057/T058); the flip and the by-observation confirmation are quickstart.md §10 steps 4–5.**
- [ ] T061 [US5] Run `@modelcontextprotocol/inspector` against live: discovery → DCR → authorize → **sign in with email and password** → consent → `tools/list` → `get_manager_brief`. Record the transcript in `quickstart.md`.
  - ⛔ **BLOCKED against LIVE — but the equivalent was done locally and is the strongest available evidence: `mcp-connector.integration-spec.ts` drives the real `@modelcontextprotocol/sdk` client through discovery → DCR → authorize → consent → PKCE → initialize → tools/list → get_manager_brief, 25/25 green. Running the Inspector against live is quickstart.md §5.1.**
- [ ] T062 [US5] **Claude mobile** against live — connect, list, brief. Fill in the quickstart §6 matrix with what the client actually did. (SC-002)
  - ⛔ **BLOCKED — needs a phone. quickstart.md §6.**
- [ ] T063 [US5] **Claude desktop** against live, through the same remote connector (not the stdio bridge). Fill in the matrix. (SC-002)
  - ⛔ **BLOCKED — needs Claude desktop against the live endpoint. quickstart.md §6.**
- [ ] T064 [US5] **ChatGPT mobile** against live. Fill in the matrix. If it requires particular capability names, implement the `search`/`fetch` aliases behind `MCP_CHATGPT_COMPAT`, enable it, and re-test — **aliases only, no new capability** (research D14, SC-002).
  - ⛔ **BLOCKED — needs a phone. The `search`/`fetch` aliases ARE implemented behind `MCP_CHATGPT_COMPAT` (default off) and unit-tested; whether they are needed is exactly what this task must observe rather than assume.**
- [ ] T065 [US5] Run the **8-case refusal battery against live** per `quickstart.md` §7, including the byte-identical comparison of a wrong-organization refusal against an unknown-organization refusal, and a session token presented to the connector. Record the results. (SC-016, SC-009, SC-010, SC-011)
  - ⛔ **BLOCKED against LIVE. The full battery runs locally against a real listening server in `mcp-connector.integration-spec.ts`, including the byte-identical wrong-org/unknown-org comparison and a session token presented to the connector. quickstart.md §7 is the live script.**
- [ ] T066 [US5] Scan live logs for token material after the verification run. (SC-014)
  - ⛔ **BLOCKED — needs live CloudWatch logs. quickstart.md §7.**
- [ ] T067 [US5] Verify the kill switch **by observation**: set `MCP_GATEWAY_ENABLED=false`, redeploy, confirm 404; re-enable. (FR-039, SC-017)
  - ⛔ **BLOCKED — needs live. The kill switch is unit-tested (`mcp-gateway.module.spec.ts`: only the exact string `true` mounts anything); verifying 404 by observation is quickstart.md §8.**
- [x] T068 [US5] Record the operational runbook in `deploy/aws/README.md`: enable, disable, rotate `MCP_TOKEN_SECRET`, revoke a grant, read the audit trail.

**Checkpoint**: the feature exists in the world, not only in the repository.

---

## Phase 8: User Story 6 — Acknowledging from the phone (P3)

**Goal**: the one gated write.

**Independent Test**: with `mcp:ack`, acknowledge and see it in the war room; without it, the capability is absent and refused; nothing else changes.

### Tests for US6 ⚠️ write first

- [x] T069 [P] [US6] `libs/mcp-gateway/test/tools.spec.ts` (extend) — `acknowledge_incident` is advertised **iff** the scope set contains `mcp:ack`, and is refused when named without it. (FR-036, SC-008)
- [x] T070 [P] [US6] `apps/core-api/test/integration/mcp-gateway.integration-spec.ts` — a member with the scope succeeds; a **guest is refused**; an incident-scoped session behaves per its scope; severity, lifecycle, approvals and assignment are **unchanged** after acknowledgement; repeated calls are rate-limited. (FR-036, FR-037, SC-008)

### Implementation for US6

- [x] T071 [US6] Append `incident.manager.acknowledged` (payload `{ displayName, kind, note? ≤ 280 }`) through the existing incident event path so it is attributed, ordered, replayable, visible in the room feed, and included in the postmortem for free. **No new table, no state field.** (data-model §9)
- [x] T072 [US6] Enforce the gates in dispatch: scope, member-only, per-incident rate limit, audit. (FR-036)
- [x] T072a [US6] Add a **standing comment and a test** at the write gate recording FR-038: any future action exposed through this connector must be a proposal a human approves inside the war room with a dry-run preview, never a direct execution. FR-038 is a constraint on future change rather than buildable behaviour, so the gate is where it is recorded — a reviewer adding a capability meets it there. (FR-038)
- [x] T073 [P] [US6] Render the acknowledgement in the war-room feed with the manager's display name and note.

**Checkpoint**: a manager can signal awareness; nothing else became writable.

---

## Phase 9: Polish & cross-cutting

- [x] T074 [P] [POL] Update `EDGE_AGENT_INTEGRATION.md` — the connector as the read-only, manager-facing lens; the stdio bridge (012) unchanged as the engineer's write-capable path; Claude desktop uses the connector, not the bridge.
- [x] T075 [P] [POL] Update `README.md` with the connector and how to find its URL. (FR-046)
- [x] T076 [P] [POL] Add the dev-RLS risk to `specs/OPEN-WORK.md`: dev's `DATABASE_URL` uses the Postgres superuser, so RLS is inert and the explicit tenant filter is the *only* isolation there. **SC-009's defense-in-depth is single-layer on the one environment we can verify against.** The durable fix is a non-superuser application role.
- [x] T077 [P] [POL] Sweep for leftover raw-identifier usage across `libs/mcp-gateway` and `apps/core-api/src/mcp-gateway`; delete 030's dead Keycloak code paths and any now-unreferenced config.
- [x] T078 [P] [POL] A performance check on a long incident: one bounded timeline read per request, and the brief stays within its size bound with `coverage.truncated` set. (FR-026, research D16.3)
- [ ] T079 [POL] Run `quickstart.md` end to end as written, from a clean state, and fix anything that does not work exactly as documented.
  - ⛔ **PARTIAL — §1–§3, §5.0, §9 and §11 of quickstart.md are verified; §4–§8 need an operator (see §10).**

---


---

## ✅ Implementation status (2026-08-01)

**74 of 84 tasks done.** US1–US6 are implemented — including US6, which was P3 and droppable.

**The 10 unchecked tasks are all live-environment tasks** (T059–T067) plus T079's live half. Every
one needs an operator with AWS credentials and, for three of them, a phone. They are deliberately
left unchecked rather than marked done on the strength of code that compiles — that distinction is
the entire lesson of feature 030, and marking them green here would recreate its failure exactly.
`quickstart.md` §10 lists what a human must do, in order.

**Verified locally** (CI is exhausted repo-wide, so everything was run by hand):

| Check | Result |
|---|---|
| `pnpm lint` | 37 projects, pass |
| `pnpm typecheck` | 35 projects, pass |
| `pnpm test` | 36 projects, pass (192 in `libs/mcp-gateway`, 41 in `libs/auth`, 27 in `apps/core-api/src/mcp-gateway`) |
| `pnpm build` | 7 projects, exit 0 |
| `mcp-connector.integration-spec.ts` | **25/25** — the full handshake with the real MCP SDK client |
| Regression integration suites | 6 suites / 34 tests, pass (bootstrap.ts change) |
| Migrations `0001`→`0021` on a clean database | all 21 applied, in order |

**Two deviations from the artifacts, both recorded in code:**

1. **Migration is `0021_mcp_oauth`, not `0018`.** `0018`–`0020` were taken by features 043 and 037
   between planning and implementation; `main`'s head is `0020_org_sso_policy`.
2. **The OAuth endpoints are mounted by composing the SDK's individual handlers**, not by
   `mcpAuthRouter`. That router builds its paths with `new URL('/authorize', baseUrl)`, and a leading
   slash resolves against the origin — so the base path is discarded and it can only ever serve
   `/authorize`, never the contract's `/mcp/authorize`. Composing the handlers keeps the contract's
   URLs *and* keeps the advertised metadata and the mounted routes in agreement, which is the
   property that actually matters.

**Three functions named in the plan do not exist in `libs/vetting`**: `excludeQuarantined`,
`quarantinedSeqSet`, and a `projectClaims` shape with `shortfall` at top level. The real API is
`projectVetting(...).quarantinedSeqs` / `isQuarantined` and `claim.outcome.shortfall.text`; the
implementation uses those.

## Dependencies & Execution Order

### Phase dependencies

- **Setup (1)** → no dependencies.
- **Foundational (2)** → after Setup. **Blocks every user story.** T007→T008 (schema before migration); T009→T010 (test before implementation); T011→T012→T013.
- **US1 (3)** → after Foundational. **Blocks US2–US6 in practice**, because nothing is reachable without a session. Tests T017–T021 before T022–T030.
- **US2 (4)** → after US1. Tests T031–T036 before T037–T043.
- **US3 (5)** → after US1; shares projections with US2 (T046/T047 are the same code as the brief's `pendingDecisions`/`ownership`), so US2-then-US3 avoids writing them twice.
- **US4 (6)** → after US1. Independent of US2/US3 in code, though the disambiguation path is most visible through the brief.
- **US5 (7)** → after whatever is to be verified exists. **Release gate for all stories.**
- **US6 (8)** → after US1. Fully independent and droppable.
- **Polish (9)** → last.

### Parallel opportunities

- T003/T004 (setup) in parallel.
- All Foundational `[P]` tests (T009, T011, T014) in parallel.
- Within each story, all `[P]` test tasks in parallel before implementation.
- US4 and US6 can proceed in parallel with US2/US3 once US1 lands.
- T062/T063/T064 (the three clients) are independent of each other once T060 is live.

### Implementation strategy

**MVP** = Setup + Foundational + **US1** + **US2** + the US5 tasks that verify those two (T057–T063, T065–T067). That is: a manager connects from a real phone in an environment with no identity provider, and gets an honest brief. Everything else is increment.

**Do not defer US5 past US2.** The moment the brief works locally is the moment to enable it on dev — that is the specific correction for feature 030, and deferring it recreates the failure.

---

## Traceability

Per-requirement, so a gap is visible rather than hidden inside a range.

| FR | Tasks | | FR | Tasks |
|---|---|---|---|---|
| FR-001 | T025 | | FR-024 | T034, T038 |
| FR-002 | T025 | | FR-025 | T041 |
| FR-003 | T018, T024, T027 | | FR-026 | T035, T039, T078 |
| FR-004 | T024, T027 | | FR-027 | T035 |
| FR-005 | T024, T027 | | FR-028 | T044, T046, T048 |
| FR-006 | T017, T022 | | FR-029 | T045, T047 |
| FR-007 | T021, T022, **T022a** | | FR-030 | T012, T056 |
| FR-008 | T009, T010, T023, T026 | | FR-031 | T049, T052, T053 |
| FR-009 | T019, T026 | | FR-032 | T050 |
| FR-010 | T026 | | FR-033 | T051, T054 |
| FR-011 | T019, T049 | | FR-034 | T044, T050 |
| FR-012 | T029 | | FR-035 | T011, T013 |
| FR-013 | T020, T023 | | FR-036 | T069, T070, T072 |
| FR-014 | T030, T066 | | FR-037 | T070, T071 |
| FR-015 | T038 | | FR-038 | **T072a** (constraint on future change) |
| FR-016 | T036, T038 | | FR-039 | T016, T067 |
| FR-017 | **T041a** | | FR-040 | T060–T065 |
| FR-018 | T031, T037 | | FR-041 | T057, **T030a** |
| FR-019 | T033, T038 | | FR-042 | T030, T072 |
| FR-020 | T033, T042 | | FR-043 | T039, T040 |
| FR-021 | T032, T037 | | FR-044 | **T030b** |
| FR-022 | T031, T037 | | FR-045 | T041 |
| FR-023 | T035, T038 | | FR-046 | T029, T075 |

| SC | Tasks | | SC | Tasks |
|---|---|---|---|---|
| SC-001 | T018, T061 | | SC-010 | T009, T019, T065 |
| SC-002 | T062–T064 | | SC-011 | T019, T065 |
| SC-003 | T043, T062 | | SC-012 | T020 |
| SC-004 | T033, T043 | | SC-013 | T014, T015, T045, T056 |
| SC-005 | T032 | | SC-014 | T014, T066 |
| SC-006 | T034 | | SC-015 | T030, T072 |
| SC-007 | T011, T065 | | SC-016 | T065 |
| SC-008 | T069, T070 | | SC-017 | T067 |
| SC-009 | T019, T051, T065, T076 | | SC-018 | T049 |

**Coverage: 46/46 FRs, 18/18 SCs.** FR-038 is a constraint on future change rather than buildable behaviour; T072a records it at the write gate, which is where a reviewer adding a capability will meet it.

**Total: 84 tasks** (T001–T079 plus T022a, T030a, T030b, T041a, T072a, added by the analyze pass to close coverage gaps) across 6 user stories, 2 shared phases, and polish.
