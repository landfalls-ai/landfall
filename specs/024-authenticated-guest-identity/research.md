# Research & Decisions — Feature 024

Phase 0 output. Each decision records what was chosen, why, and the alternatives rejected. Buy-vs-build evidence is included where a capability is infra-shaped (constitution Principle I).

## D1 — OAuth mechanism for the CLI/MCP: Authorization Code + PKCE on the existing Keycloak

**Decision**: Add a **new public OAuth client** (`landfall-cli`, `publicClient: true`, PKCE `S256` required, `standardFlowEnabled`, `directAccessGrantsEnabled: false`) to the existing `landfall` Keycloak realm (`deploy/docker/keycloak/landfall-realm.json`). The `landfall` CLI runs a standard Authorization-Code + PKCE flow: generate `code_verifier`/`code_challenge`, open the browser to `${KEYCLOAK_URL}/realms/landfall/protocol/openid-connect/auth`, receive the code on a **loopback** redirect (`http://127.0.0.1:<ephemeral>/callback`), exchange at `.../token`, and cache the access + refresh token locally.

**Rationale**: Reuses the already-adopted IdP (Principle I) — no new auth server. PKCE + loopback is the standard, MCP-aligned pattern for native/CLI clients and needs **no new runtime dependency** (Node `http` + `crypto`). Keeps the browser (with the user's existing Keycloak session/SSO) as the trust anchor, so "already authenticated" = a valid cached/refreshable token.

**Buy-vs-build evidence**: Keycloak (CNCF-adjacent, already running) provides the authorization endpoint, PKCE, refresh, and revocation. Building a bespoke OAuth server or device-authorization service was rejected — duplicates Keycloak and violates Principle I. `@nestjs/passport`/an OIDC strategy was considered for the *server* side but is unnecessary: the server only needs to *verify* tokens (D2), not run a login flow.

**Alternatives considered**:
- *Device Authorization Grant (RFC 8628)*: better for headless shells, but adds a poll loop and a device-code UX; deferred as a future option (the loopback flow degrades to "paste this URL + code" when no browser can open). Noted in quickstart.
- *Reuse the magic-link/edge-ticket only*: rejected — the user explicitly asked for native OAuth; tickets stay as the incident-scoped fallback for non-members.
- *Per-tenant Keycloak realms*: rejected for now — the deployment uses a single `landfall` realm with per-org IdP brokering; org membership is resolved from the verified `sub` via Prisma/OpenFGA (unchanged). Home-realm discovery is out of scope.

## D2 — Unified dual-issuer token verifier

**Decision**: Extract the duplicated HS256 verify logic (in `session-auth.guard.ts`, `realtime.gateway.ts:verifySession`, and `edge-share.service.ts`) into one `libs/auth` verifier that accepts **either**:
- a **native** session JWT — `iss=landfall-core`, **HS256**, `AUTH_SESSION_SECRET`; or
- a **Keycloak** access token — `iss=${KEYCLOAK_URL}/realms/landfall`, **RS256**, verified via `createRemoteJWKSet` (already imported in `libs/auth/jwt-auth.guard.ts`).

The verifier branches on `iss` and passes an explicit per-branch `algorithms` allow-list to `jose.jwtVerify` (HS256-only vs RS256-only) to prevent algorithm-confusion. It returns a normalized principal `{ sub, email, displayName?, kind, edge?, roles? }`, preserving the existing `edgeScopeFromClaims` default-deny (a Keycloak token has no `edge` claim ⇒ always a plain session, never accidental edge-scope bypass).

**Rationale**: One verifier keeps REST, WebSocket, and edge-join behavior identical (FR-005) and removes three drift-prone copies. JWKS is cached in-process; multi-replica safe.

**Alternatives**: keep per-surface verifiers (rejected — drift, and each would need the Keycloak branch added anyway); introduce token exchange to convert Keycloak tokens into native sessions (rejected — extra hop, extra secret surface; direct verification is simpler and standard).

**Gotchas encoded as requirements**: never verify an RS256-claimed token with the HS256 secret (or vice-versa); `landfall-core`'s `serviceAccountsEnabled:false` vs the admin service's `client_credentials` grant is a pre-existing config gap to fix while touching the realm file.

## D3 — Member display name: add `User.displayName` (resolved live)

**Decision**: Add `displayName` (and keep initials derived, not stored) to the `User` model. Populate it: at magic-link onboarding (prompt/optional, default from email local-part until set), from Keycloak/SCIM `displayName` when present (D1/existing SCIM), and via a profile edit. Member names are resolved **at projection/read time** by joining `humanActorId → User.displayName` — events stay immutable and reflect the *current* name.

**Rationale**: There is no server-side name today (only email + UUID). Live resolution respects event-sourcing (Principle IV): a profile rename retroactively fixes attribution everywhere without rewriting history.

**Alternatives**: stamp the member name on every event (rejected — freezes a mutable attribute onto immutable events; rename would desync history vs. present).

## D4 — Guest identity: stamped on the join event, incident-scoped, capability-limited

**Decision**: Introduce a `guest` actor kind. A guest arrives via an incident share link; if `guestJoinEnabled` is ON and the redeemer is **unauthenticated**, redemption requires a validated `displayName` and mints a **guest-scoped** session (pseudo `humanActorId = guest:<uuid>`, `aud=landfall-edge`, one incident, no `User` row, capability set = join/heartbeat/contribute/presence/summary only). The guest's `displayName` + `kind:'guest'` are **stamped on the `edge.participant.joined` event** and carried forward by projections (same mechanism as `edgeAgentLabel` today).

**Rationale**: Guests have no durable identity to resolve later, so their name must live on the event (Principle IV — reconstructable). Incident-scope + capability limits keep default-deny (Principle II) and human-in-the-loop (Principle V — read + propose only).

**Alternatives**: create ephemeral `User` rows for guests (rejected — pollutes the member/identity space, complicates SCIM/billing); a separate anonymous room directory (rejected — out of scope, per spec assumption).

## D5 — Agent naming: required, non-default label

**Decision**: The MCP `join_war_room` / bridge join must carry a **non-empty, validated** agent name (reject the silent `edge-agent` default); server-side `EdgeService.join` requires it. The agent's name is treated like a guest name (stamped + carried forward), and its avatar uses the existing `agentColor()`/`initials()` helpers.

**Rationale**: FR-016/FR-017 — no participant (agents included) may appear as a hash; the current optional-with-default label allows nameless agents.

## D6 — Org "guest join" setting: `Organization.guestJoinEnabled`, admin-gated + audited

**Decision**: Add `guestJoinEnabled Boolean @default(false)` to `Organization` (alongside `ssoEnabled`/`scimEnabled`). Expose `GET/PUT /o/:slug/guest-join` via a controller copied from the SSO pattern — `@UseGuards(SessionAuthGuard, PoliciesGuard)` + `@RequirePermission('admin', { objectType:'organization', param:'slug' })` (OpenFGA `admin` relation). Every change emits an audit entry. Enforcement is **server-side at join/redeem** (D4), not UI-only.

**Rationale**: Mirrors an established, reviewed pattern (SSO/SCIM toggles); admin-gating is guard/OpenFGA-based, not a client role check (Principle II); default OFF is secure-by-default.

**Alternatives**: a per-incident guest flag (rejected — spec says global); a role/entitlement gate (rejected — the org boolean is the simplest correct gate).

## D7 — Chat panel collapse + drag/resize + persistence

**Decision**: Extend `warroomStore` with a `chatLayout { collapsed, width, x, y }` and persist it with the app's existing **manual-localStorage idiom** (as in `apps/web/src/theme/theme.ts`), keyed per-user/per-device. Drive `.wr-room` sizing from inline style instead of flex-basis; implement collapse (reuse existing `roomCollapsed`) and a **custom pointer-event resizer/drag handle** (no new dependency). Clamp position/size into the viewport.

**Rationale**: No drag/resize lib is installed; the interaction is small and bespoke-cheap. Reusing the `theme.ts` persistence pattern keeps the codebase consistent (no new `zustand/persist` dependency introduced solely for this).

**Alternatives**: `react-rnd`/`react-grid-layout` (rejected — new dependency for a small need); `zustand/middleware persist` (viable but introduces a new persistence pattern; deferred unless the manual approach proves noisy).

## D8 — Widget "building" state: a real lifecycle phase + narration

**Decision**: Add a `building` value to `WidgetStatus` (currently `pending|rendered|no-data|failed`) OR treat `pending` as `building` visually — chosen: keep `pending` as the state and render it as a **skeleton/shimmer** (the `WidgetCard` already shows a "building…" badge + "Generating & validating…" body for `pending`; upgrade its CSS). Add a **chat narration line** by admitting `agent.widget.requested`/`codegen` (and `edge.widget` build start) into `ChatStream`'s filter and adding a renderer case ("✦ building &lt;title&gt; — running &lt;tool/query&gt;…"), transitioning to the existing "Added &lt;type&gt; → &lt;title&gt;" line on `executed`. Narration text comes only from real event fields (no fabricated code).

**Rationale**: Minimal new plumbing — the pending/skeleton hook and the executed-narration already exist; we surface the previously-silent build phase (FR-023/FR-025). A distinct `building` enum value is optional and only added if we need to distinguish "queued" from "codegen running".

**Alternatives**: a fully simulated code-writing stream (rejected by the user — must reflect real tool activity); a new synthetic event type (rejected — reuse existing `agent.widget.*`/`edge.widget` events already on the timeline).

## D9 — CLI token cache & lifecycle

**Decision**: Cache the access + refresh token in `~/.config/landfall/credentials.json` (XDG-aware), file mode `0600`. On `landfall serve`/join: if a valid access token is cached, use it; if expired, refresh silently; if refresh fails, fall back to the browser login. Add `landfall login` / `landfall logout`. Tokens are per-user on the machine; never logged (stderr log prefix `[landfall]` must not print token material).

**Rationale**: FR-003/FR-004 — automatic re-admission when authenticated, forced re-auth when access lapses. No token storage exists in the bridge today; this is new but standard.

**Alternatives**: OS keychain integration (rejected for v1 — platform-specific; a `0600` file is the portable baseline, keychain is a later enhancement).

## Open questions carried to tasks/implementation (non-blocking)

- Exact profile-edit surface for `displayName` (a small onboarding/settings field) — mechanism, not scope.
- Whether to add a distinct `building` enum value vs. styling `pending` — decided at implementation per D8; either satisfies the spec.
- Backfill strategy for existing users without `displayName` (default from email local-part; prompt on next login).
