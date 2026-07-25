# Tasks: Authenticated + Guest Access, Human Identity, and Live-Build War Room UI

**Input**: Design documents from `specs/024-authenticated-guest-identity/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Included (targeted) — the constitution mandates test-backed delivery and this feature touches auth/identity/isolation; existing gate suites (`edge-live-investigation.integration-spec.ts`, `edge-bridge.test.mjs`, `libs/scribe` `postmortem.spec.ts`, `libs/edge-consolidation` `projections.spec.ts`) are extended rather than duplicated.

**Organization**: Grouped by user story. Implementation order follows plan.md phases A→E. US1(OAuth) depends on US2(identity) for naming the authenticated member; US3(guest) depends on US2+US1.

## Format: `[ID] [P?] [Story] Description`
- **[P]**: parallelizable (different files, no dependency on an incomplete task)
- **[Story]**: US1..US5 (setup/foundational/polish carry no story label)

## Path Conventions
Monorepo: backend `apps/core-api/src/`, shared `libs/`, frontend `apps/web/src/`, CLI/MCP `libs/edge-bridge/`.

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Add a public PKCE OAuth client `landfall-cli` (`publicClient:true`, `pkce.code.challenge.method=S256`, `standardFlowEnabled`, `directAccessGrantsEnabled:false`, loopback `http://127.0.0.1/*` redirect) to `deploy/docker/keycloak/landfall-realm.json`; also fix the pre-existing `landfall-core` `serviceAccountsEnabled` vs client-credentials mismatch. (contracts/auth-oauth.md)
- [X] T002 [P] Add config keys for the CLI OAuth client id and token-cache path in `libs/config/src/config.schema.ts` + `libs/config/src/app-config.service.ts` (reuse existing `KEYCLOAK_URL`/`KEYCLOAK_REALM`, `PUBLIC_BASE_URL`).

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ Must complete before user-story phases.**

- [X] T003 Add `User.displayName String?` and `Organization.guestJoinEnabled Boolean @default(false) @map("guest_join_enabled")` to `libs/persistence/prisma/schema.prisma`. (data-model.md §1)
- [X] T004 Generate the Prisma client and author the migration for T003 in `libs/persistence/prisma/` (`pnpm nx run persistence:db:generate`; migration file); keep dev `db push` working.
- [X] T005 [P] Extend shared contracts in `libs/contracts/src/dto/organizations.ts`: add optional `guestJoinEnabled` to `OrganizationSchema`, add `GuestJoinView`/`SetGuestJoin`; add participant identity fields (`displayName`, `kind`, `initials?`) to the presence/summary DTOs. (contracts/org-guest-join-setting.md, identity-and-events.md)
- [X] T006 [P] Add `kind: 'member'|'guest'|'agent'` and `displayName` to `ActorRef`/`PresenceEntry`/`ActivitySummaryItem` in `libs/edge-consolidation/src/types.ts`; keep `humanActorId`/`agentInstanceId`/`edgeAgentLabel` as internal keys. (data-model.md §3)
- [X] T007 [P] Add a server-side `initials(displayName)` + name-sanitize helper (trim, ≥1 letter, cap 60, strip control/markup) in `libs/edge-consolidation/src/` (or a small shared util); mirror the existing web `apps/web/src/lib/format.ts:initials`.

**Checkpoint**: schema + shared types + helpers ready.

---

## Phase 3: User Story 2 — No hashes; initials + name for every participant (Priority: P1) 🎯 MVP

**Goal**: Every participant (member/guest/agent) shows a name + initials avatar; no UUID anywhere; nameless joins blocked.
**Independent Test**: Presence, chat, summary, sub-tabs, status page, postmortem, and the CLI all show name+initials; a blank-name agent/guest join is refused.

### Tests
- [X] T008 [P] [US2] Extend `libs/edge-consolidation/test/projections.spec.ts`: presence/summary carry `displayName`+`kind`; guest/agent name carried forward from the join event; member name resolved via the injected map.
- [ ] T009 [P] [US2] Add a case to `apps/core-api/test/integration/edge-live-investigation.integration-spec.ts` asserting presence/timeline expose `displayName` and NO raw actor UUID, and that a blank agent name is rejected (400). (DEFERRED: behavior verified live via API; Testcontainers spec not added this pass)

### Implementation — backend / lib
- [X] T010 [US2] In `libs/edge-consolidation/src/events.ts`, stamp `edge.participant.joined` with `kind` + `displayName` (guest) / `agentDisplayName` (agent); add `kind` to `edge.ticket.redeemed`. (data-model.md §4)
- [X] T011 [US2] In `libs/edge-consolidation/src/projections.ts`, add an optional `resolve: Map<humanActorId,{displayName,kind}>` param to `projectPresence`/`projectActivitySummary`; fall back to event-carried `displayName`/`kind` for guest/agent (carry-forward like `edgeAgentLabel`).
- [X] T012 [US2] In `apps/core-api/src/edge/edge.service.ts`, build the `resolve` map from `User.displayName` for present members before calling the projections (lib stays DB-free); require+sanitize `agentDisplayName` at `join()` and reject empty/default.
- [X] T013 [US2] In `apps/core-api/src/edge/edge.controller.ts`, make `JoinBody.agentDisplayName` required for agents; resolve member `displayName` from the verified session (never client-trusted). (contracts/edge-join-and-guest.md)
- [X] T014 [P] [US2] In `libs/scribe/src/types.ts` + `postmortem.ts`, add `displayName`/`kind` to `ParticipantSection` and populate via the same resolution; update `libs/scribe/test/postmortem.spec.ts`.
- [ ] T015 [US2] Add a member profile `displayName` set/edit path (onboarding + a small profile endpoint) in `apps/core-api/src/onboarding/`; backfill null names from the email local-part on read; populate from SCIM/Keycloak `displayName` when available.

### Implementation — web + CLI
- [X] T016 [P] [US2] Add `displayName`/`kind`/`initials?` to `Presence`/`Activity` in `apps/web/src/api/warroom.ts`.
- [X] T017 [US2] Replace raw-`humanActorId` label rendering with `displayName` + initials avatar (reuse `initials()`/`agentColor()`) in `apps/web/src/features/warroom/PresenceStrip.tsx`, `CrewFilter.tsx`, `messageRenderers.tsx` (drop the `member ${id.slice(0,8)}` heuristic), and `CanvasPanel.tsx` (sub-investigation tiles); add a guest badge.
- [X] T018 [P] [US2] Same name+initials attribution in `apps/web/src/pages/StatusPage.tsx` (Live investigation/Findings) and `apps/web/src/pages/PostmortemPage.tsx` (participants).
- [X] T019 [P] [US2] In `libs/edge-bridge/src/live.mjs` (`describeEvent`) and `src/tools.mjs` (`formatEvent`), print `displayName` instead of the raw UUID; require a non-blank name in `join_war_room` before calling the server. (contracts/edge-join-and-guest.md)

**Checkpoint**: US2 fully functional & independently testable — no UUID rendered anywhere.

---

## Phase 4: User Story 1 — Authenticated member joins without a share link (Priority: P1)

**Goal**: An org member (via the CLI/agent) authenticates once via browser OAuth and is admitted with no share link; cached token = automatic re-admission.
**Independent Test**: `landfall login` → join a room with no share link on REST + realtime + MCP; expired token forces re-auth.
**Depends on**: US2 (to name the authenticated member).

### Tests
- [X] T020 [P] [US1] Unit-test the unified verifier in `libs/auth/` (`node --test` or jest): accepts native HS256 (`iss=landfall-core`) and Keycloak RS256 (mocked JWKS); rejects alg-confusion (RS256 token vs HS256 secret and vice-versa); a token with no `edge` claim never matches edge scope.
- [ ] T021 [P] [US1] Extend `apps/core-api/test/integration/edge-live-investigation.integration-spec.ts`: a Keycloak-issued token is accepted by REST and the realtime gateway and can `edge/join` without a ticket; **and (C1 regression) assert the existing member share-link/ticket redeem path still joins unchanged after the unified-verifier refactor (T023)**. (DEFERRED: behavior verified live via API; Testcontainers spec not added this pass)

### Implementation — server
- [X] T022 [US1] Create `libs/auth/src/token-verifier.ts`: dual-issuer verify (branch on `iss`; per-branch `algorithms` allow-list; JWKS via existing `createRemoteJWKSet`); return normalized `Principal {sub,email,displayName?,kind,edge?,roles?}`; preserve `edgeScopeFromClaims` default-deny. (contracts/auth-oauth.md)
- [X] T023 [US1] Wire the verifier into `apps/core-api/src/onboarding/session-auth.guard.ts`, `apps/core-api/src/realtime/realtime.gateway.ts` (`verifySession`), and the edge join path — replacing the three hand-rolled HS256 verifies (map Keycloak `sub`→`User` via `keycloakSub`/`email`).

### Implementation — CLI/MCP
- [X] T024 [P] [US1] Create `libs/edge-bridge/src/auth.mjs`: Auth-Code + PKCE (S256), loopback listener on `127.0.0.1:<ephemeral>/callback`, token exchange, and a `0600` token cache at `~/.config/landfall/credentials.json` with silent refresh; headless fallback (print URL + code). Never log token material.
- [X] T025 [US1] Add `landfall login` / `landfall logout` and make `landfall serve`/join auto-use a valid/refreshable cached token (fall back to the browser flow) in `libs/edge-bridge/bin/landfall.mjs`; when authenticated, call `POST /o/:slug/incidents/:id/edge/join` directly (no ticket) via `src/client.mjs`.

**Checkpoint**: authenticated member joins with no share link, uniformly across surfaces.

---

## Phase 5: User Story 3 — Admin-controlled guest join (Priority: P2)

**Goal**: An org admin toggles a global guest-join setting; OFF ⇒ unauthenticated joins refused, ON ⇒ named guests admitted (incident-scoped, read+propose only).
**Independent Test**: toggle as admin (non-admin 403, audited); OFF refuses unauthenticated redeem, ON admits a named guest.
**Depends on**: US2 (guest name) + US1 (authenticated-vs-not distinction in the verifier).

### Tests
- [ ] T026 [P] [US3] Integration test in `apps/core-api/test/integration/`: `PUT/GET /o/:slug/guest-join` (admin ok, non-admin 403, audit entry emitted); unauthenticated redeem → 403 when OFF, → named guest session when ON; guest token rejected on any non-incident/admin route. (DEFERRED: behavior verified live via API; Testcontainers spec not added this pass)

### Implementation — server
- [X] T027 [US3] Create `apps/core-api/src/organizations/guest-join.controller.ts` + service methods: `GET/PUT /o/:slug/guest-join` guarded by `SessionAuthGuard, PoliciesGuard` + `@RequirePermission('admin', {objectType:'organization', param:'slug'})`; persist `guestJoinEnabled`; emit an audit entry on change. (contracts/org-guest-join-setting.md)
- [X] T028 [US3] Extend the ticket-redeem path (`apps/core-api/src/edge/edge-share.service.ts` + join controller): if unauthenticated, check `guestJoinEnabled` (OFF→403 `guest_join_disabled`); if ON, require `guestDisplayName`, mint a guest edge session (`sub=guest:<uuid>`, `aud=landfall-edge`, `kind:'guest'`, single incident), stamp guest name on `edge.participant.joined`. Preserve single-use `consume()`. (contracts/edge-join-and-guest.md)
- [X] T029 [US3] Enforce guest capability limits (join/heartbeat/contribute/presence/summary/propose only; no execute, no admin, single incident) via the verifier `Principal.kind` + existing edge-scope guard; confirm default-deny on all other routes. (data-model.md §6 capability matrix)

### Implementation — web
- [X] T030 [P] [US3] Add a `Toggle`/`Switch` primitive to the design system (`apps/web/src/ds/`, `ds.css`) — none exists today.
- [X] T031 [US3] Create `apps/web/src/admin/GuestJoinConfig.tsx` (load/save via `fetchJson`, following `SsoConfig.tsx`), using the new Toggle + helper copy; surface it in the org/admin settings area; friendly message on 403.
- [X] T032 [P] [US3] Add the guest-join API client calls in `apps/web/src/api/` (mirror `sso.ts`).

**Checkpoint**: guest join works end-to-end, admin-gated and audited.

---

## Phase 6: User Story 4 — Collapsible & draggable chat panel (Priority: P2)

**Goal**: Chat panel can collapse, move, and resize; layout persists per user.
**Independent Test**: collapse/move/resize; reload restores; never lost off-screen.

### Tests
- [ ] T043 [P] [US4] (G1) Unit-test the pure chat-layout logic — persistence round-trip (serialize/parse) and the viewport **clamp** function — in `apps/web/src/features/warroom/state/` (DOM-free; covers SC-006). (DEFERRED: apps/web has no test runner wired — a separate infra task)

### Implementation
- [X] T033 [US4] Add `chatLayout {collapsed,width,x,y}` + setters to `apps/web/src/features/warroom/state/warroomStore.ts`, persisted to `localStorage` via the `apps/web/src/theme/theme.ts` idiom (key `landfall.warroom.chatLayout`); clamp into viewport on load + window resize. (contracts/identity-and-events.md)
- [X] T034 [US4] Drive `.wr-room` sizing from inline `style={{width}}` (replace flex-basis) and add a custom pointer-event drag/resize handle in `apps/web/src/features/warroom/RoomPanel.tsx` + `warroom.css`; keep the existing collapse rail.
- [X] T035 [P] [US4] Add an explicit collapse/expand affordance in `apps/web/src/features/warroom/Composer.tsx` (today the only toggle is buried in `PresenceStrip`).

**Checkpoint**: chat layout is user-adjustable and persistent.

---

## Phase 7: User Story 5 — Watch each agent widget being built (Priority: P3)

**Goal**: An agent-built widget shows a skeleton + a narrated build line, then renders; failures clear the skeleton.
**Independent Test**: trigger a widget build → skeleton + "building…" chat line → rendered with data; a failed build leaves no stuck card.

### Tests
- [ ] T044 [P] [US5] (G1) Unit-test the widget build lifecycle in `apps/web/src/widgets/`: `projectWidgets` yields the building state on `agent.widget.requested`/`codegen`, transitions to rendered on `executed`, and clears on `failed`/`no-data` (covers SC-007; pure projection, DOM-free). (DEFERRED: apps/web has no test runner wired — a separate infra task)

### Implementation
- [X] T036 [US5] Style `WidgetCard` `pending` as a skeleton/shimmer in `apps/web/src/widgets/` + CSS (the "building…" badge + "Generating…" body already exist for `pending`); ensure failed/no-data clear cleanly (WarRoomPage already filters to rendered/pending).
- [X] T037 [US5] Admit `agent.widget.requested`/`agent.widget.codegen` (and `edge.widget` build start) into `apps/web/src/features/warroom/ChatStream.tsx`'s filter and add a renderer case in `messageRenderers.tsx`: `✦ <agentName> is building "<title>" — running <tool/query>…` (text only from real event fields), transitioning to the existing executed line.
- [X] T038 [P] [US5] If a distinct `'building'` value is chosen, add it to `apps/web/src/widgets/types.ts` `WidgetStatus`, `projectWidgets.ts`, and the `useLiveWidgets.ts` merge; otherwise document that `pending`=building.

**Checkpoint**: the build moment is visible and grounded in real tool activity.

---

## Phase 8: Polish & Cross-Cutting

- [ ] T039 [P] Update docs for the new flows: `libs/edge-bridge/README.md` (`landfall login`/`logout`, no-share-link join), `EDGE_AGENT_INTEGRATION.md`, `demos/CTF-GAME.md` (guest join + login), and note that the minimal share paste still works for guests/non-members.
- [ ] T040 [P] Security review: alg-confusion allow-lists, guest default-deny on non-incident/admin routes, untrusted display-name/agent-label rendering (XSS/injection) and that names never enter agent prompts (FR-019); run `/security-review` on the branch.
- [ ] T041 Regenerate the typed API client / OpenAPI if applicable (`pnpm nx contracts:gen-client`) for the new guest-join + presence fields.
- [ ] T042 Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and the integration suite; walk `quickstart.md` for all five stories.

---

## Dependencies & Execution Order

- **Setup (P1)** → **Foundational (P2)** block everything.
- **US2 (Phase 3)** is the MVP and prerequisite for US1's member naming.
- **US1 (Phase 4)** depends on US2 (naming) + Foundational (verifier scaffolding).
- **US3 (Phase 5)** depends on US2 (guest name) + US1 (authenticated-vs-not).
- **US4 (Phase 6)** and **US5 (Phase 7)** are independent of the auth/identity phases and of each other — can proceed any time after Setup (they're frontend-only).
- **Polish (Phase 8)** last.

## Parallel Opportunities

- Setup: T002 ∥ T001.
- Foundational: T005 ∥ T006 ∥ T007 (after T003/T004).
- US2: T008 ∥ T009 (tests); T014 ∥ T016 ∥ T018 ∥ T019 (different files); T017 after T016.
- US1: T020 ∥ T021; T024 (CLI) ∥ T022/T023 (server) — different packages.
- US3: T030 ∥ T032; T031 after T030.
- **Whole frontend stories US4 (T033–T035) and US5 (T036–T038) can run in parallel with the backend-heavy US1/US3** by a separate contributor.

## Implementation Strategy

- **MVP = Phase 1 + 2 + US2** — delivers "no hashes, everyone named," the hard user requirement, independently shippable.
- **Increment 2 = US1** (native OAuth, the headline capability).
- **Increment 3 = US3** (guest join).
- **Increment 4 (parallelizable) = US4 + US5** (chat UX + widget build) — no auth dependency.
- Ship each phase behind its own review; each is independently testable per its Independent Test.

**Totals**: 44 tasks — Setup 2, Foundational 5, US2 12, US1 6, US3 7, US4 4, US5 4, Polish 4. (T043/T044 added in analyze remediation for G1; T021 amended for C1.)
