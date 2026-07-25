# Implementation Plan: Authenticated + Guest Access, Human Identity, and Live-Build War Room UI

**Branch**: `024-authenticated-guest-identity` | **Date**: 2026-07-25 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/024-authenticated-guest-identity/spec.md`

## Summary

Give the war room real identity and real access control without leaving the existing stack:

1. **Native OAuth for the CLI/MCP + edge channels** — add an OAuth 2.1 Authorization-Code + PKCE flow the `landfall` CLI runs against Landfall's **existing Keycloak** (a new *public* PKCE client + loopback redirect), cache the token locally, and admit an already-authenticated org member into a room with no share link. Unify the three hand-rolled HS256 verifiers into one **dual-issuer** verifier (native HS256 *or* Keycloak RS256/JWKS) used by REST, WebSocket, and the edge join path.
2. **Org "guest join" setting** — a new `Organization.guestJoinEnabled` flag (default OFF), admin-gated via the existing OpenFGA `admin`-relation pattern (copy of the SSO controller), audited, and enforced server-side at join/redeem: OFF ⇒ unauthenticated joins refused; ON ⇒ redeemer becomes a named **guest**.
3. **Human identity everywhere** — add `User.displayName`; introduce a resolved participant shape `{ displayName, initials, kind: member|guest|agent }` threaded through presence, activity summary, sub-tabs, chat/timeline attribution, status page, and postmortem. Members resolve name **live** (immutable events); guests/agents **stamp** their required, sanitized name on the join event. No surface ever renders a raw UUID; nameless joins are blocked.
4. **War-room UI** — collapsible + draggable/resizable chat panel with per-user persisted layout (following the app's `theme.ts` localStorage idiom + a custom pointer resizer, no new dep); and a visible widget **building** state (skeleton on canvas + a narrated chat line) grounded in the real `agent.widget.*` / `edge.widget` tool events.

Artifact sharing (former US6) is split to **feature 025** and out of scope here (024 identity is its dependency).

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22; backend NestJS 11; frontend React 18 + Vite; the `landfall` edge bridge is dependency-light ESM (`.mjs`).
**Primary Dependencies**: `jose` (JWT sign/verify, incl. `createRemoteJWKSet` already used in `libs/auth/jwt-auth.guard.ts`), Keycloak 26 (OIDC authorization server, already deployed), Prisma 6 + PostgreSQL 16, socket.io + Redis/Valkey adapter (realtime, multi-instance), OpenFGA (fine-grained authz), TanStack Query + zustand (web). **No new runtime libraries required**: the CLI PKCE flow uses Node's built-in `http`/`crypto` (loopback listener + S256 challenge); the chat resizer uses native pointer events.
**Storage**: PostgreSQL (event store + projections; `User`, `Organization`); Redis (realtime pub/sub + presence fan-out); a local **token cache file** for the CLI (XDG/`~/.config/landfall/`, `0600`).
**Testing**: Jest (unit), `node --test` (edge-bridge ESM), Testcontainers integration (real Postgres/Redis/Keycloak/OpenFGA) — extend `edge-live-investigation.integration-spec.ts`.
**Target Platform**: Kubernetes services; modern browsers; local developer machines (CLI).
**Project Type**: Web application (NestJS backend + React frontend in one monorepo) plus a CLI/MCP library (`libs/edge-bridge`).
**Performance Goals**: realtime attribution/build-state updates perceived as instant (existing socket path); dual-issuer verify adds at most one cached JWKS round-trip per key rotation (JWKS cached in-process).
**Constraints**: default-deny everywhere; no alg-confusion (explicit per-issuer `algorithms` allow-list); guest sessions incident-scoped + read/propose-only; display names & agent labels are untrusted input (sanitized, length-capped, never instructions); name resolution via shared DB (no per-instance in-memory identity cache) to stay correct across replicas; tenant isolation (RLS) preserved.
**Scale/Scope**: multi-tenant, multi-replica; ~6 touched backend modules (auth/onboarding, edge, organizations, realtime, scribe, persistence), the edge-bridge CLI, and ~10 web components.

## Constitution Check

*GATE: evaluated against `.specify/memory/constitution.md` v1.0.0. Re-checked after Phase 1 (below).*

| Principle | Assessment | Verdict |
|---|---|---|
| **I. Buy/Adopt over Build (CNCF-first)** | OAuth reuses the already-adopted **Keycloak** as the authorization server (new *public PKCE client*, not a new IdP); no bespoke auth server. PKCE loopback + token cache are thin standard-protocol glue, not infra. `research.md` records the adopt-vs-build evaluation. | ✅ Pass |
| **II. Security & Multi-Tenant Isolation First** | Default-deny preserved; unified verifier is alg-confusion-safe (per-issuer algs); guest tokens incident-scoped + capability-limited; guest-join setting admin-gated via OpenFGA `admin` relation + audited; names/labels treated as untrusted; RLS/tenant isolation untouched. | ✅ Pass |
| **III. Scale & Statelessness** | Name resolution is a shared-DB lookup passed into the pure projection layer (no per-replica identity cache); realtime keeps the Redis Socket.IO adapter; no new single-node state (CLI token cache is client-local, not server state). | ✅ Pass |
| **IV. Event-Sourced Truth & Auditability** | Timeline stays source of truth: member names resolved at projection time (events immutable, reflect current identity); guest/agent names **stamped** on the join event (no durable identity to resolve) and carried forward by projection, mirroring how `edgeAgentLabel` already propagates. Guest-join setting changes emit audit entries. | ✅ Pass |
| **V. Human-in-the-Loop** | No new unattended writes; remediations stay propose-only; guests get read + propose-only, no execute, no admin. | ✅ Pass |
| **VI. Monorepo & NestJS Discipline** | Reuse Guards (unified verifier behind `SessionAuthGuard`/gateway), the SSO controller pattern for the guest-join setting, CQRS/event store, `@nestjs/config`; shared verifier lives in `libs/auth`. | ✅ Pass |
| **VII. Spec-Driven, Test-Backed** | This SDD flow; contracts updated (`contracts/`); integration/eval coverage extended; CI gates. | ✅ Pass |

**Result**: No violations — Complexity Tracking table intentionally empty.

## Project Structure

### Documentation (this feature)

```text
specs/024-authenticated-guest-identity/
├── plan.md              # this file
├── research.md          # Phase 0 — key decisions (OAuth-on-Keycloak, dual-issuer, identity, UI)
├── data-model.md        # Phase 1 — schema deltas + participant/identity model + states
├── quickstart.md        # Phase 1 — how to exercise each user story
├── contracts/           # Phase 1 — OAuth/CLI, edge join, guest-join setting, presence, events
│   ├── auth-oauth.md
│   ├── edge-join-and-guest.md
│   ├── org-guest-join-setting.md
│   └── identity-and-events.md
└── checklists/requirements.md   # from /speckit.specify
```

### Source Code (repository root)

```text
libs/
├── auth/                         # unified dual-issuer verifier (HS256 native | RS256 Keycloak JWKS)
│   └── src/{token-verifier.ts (NEW, extracted+extended), jwt-auth.guard.ts (reuse JWKS)}
├── edge-consolidation/           # participant identity in projections
│   └── src/{types.ts, events.ts, projections.ts}   # add kind + displayName; guest-name carry-forward
├── edge-bridge/                  # the landfall CLI/MCP
│   ├── bin/landfall.mjs          # new `login`/`logout`; auto-use cached token; require agent name
│   └── src/{auth.mjs (NEW: PKCE+loopback+cache), client.mjs, tools.mjs, link.mjs}
├── contracts/                    # DTOs: guest-join setting, join displayName, presence.displayName+kind
├── persistence/prisma/schema.prisma   # User.displayName; Organization.guestJoinEnabled
└── scribe/                       # postmortem participant sections carry displayName/kind

apps/core-api/src/
├── auth|onboarding/              # session-auth.guard.ts → use shared verifier; profile displayName
├── edge/                         # edge.controller/service: require+resolve displayName; guest join path
├── organizations/                # guest-join controller/service (copy SSO admin pattern) + audit
├── realtime/realtime.gateway.ts  # use shared verifier; accept Keycloak tokens
└── keycloak bootstrap            # deploy/docker/keycloak/landfall-realm.json → add public PKCE client

apps/web/src/
├── features/warroom/             # PresenceStrip, CrewFilter, messageRenderers, CanvasPanel, RoomPanel,
│   │                             #   Composer, WidgetCard, state/warroomStore.ts, warroom.css
│   └── lib name-resolution + reuse initials()/agentColor()
├── admin/GuestJoinConfig.tsx (NEW) + a ds Toggle (NEW)
├── pages/{StatusPage,PostmortemPage}.tsx    # name+initials attribution
└── widgets/{types.ts, projectWidgets.ts}, hooks/useLiveWidgets.ts  # 'building' status + skeleton
```

**Structure Decision**: Web-application + CLI monorepo layout (Option 2 + a CLI lib). No new top-level projects; all work lands in existing `apps/` and `libs/`, honoring Principle VI (inherit shared foundations, no boilerplate copies).

## Phasing (implementation order, by spec priority)

- **Phase A (P1 — identity, US2)**: `User.displayName` + profile/backfill; participant `{displayName,initials,kind}` through projections/presence/summary/sub-tabs/chat/status/postmortem; required-name enforcement for guests/agents. *Deliverable: no UUID anywhere; nameless joins blocked. Independent of OAuth.*
- **Phase B (P1 — OAuth, US1)**: Keycloak public PKCE client; CLI `login`/token-cache/auto-use; unified dual-issuer verifier across REST + WS; authenticated member joins without a share link.
- **Phase C (P2 — guest join, US3)**: `Organization.guestJoinEnabled` + admin controller (OpenFGA `admin`) + audit; guest actor kind + guest-scoped redeem; server enforcement at join/redeem; web admin toggle.
- **Phase D (P2 — chat UI, US4)**: collapsible + draggable/resizable chat panel; per-user persisted layout.
- **Phase E (P3 — widget build, US5)**: `building` widget status + canvas skeleton + narrated chat line from real `widget.*` events.

Phases A–E are independently testable/deployable slices (each maps to a user story). B depends on A for naming the authenticated member; C depends on A (guest name) and B (authenticated-vs-not distinction).

## Complexity Tracking

> No constitution violations — no entries required.
