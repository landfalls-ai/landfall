# Implementation Plan: Manager Incident Companion (Hosted MCP for Claude Mobile / Claude Desktop / ChatGPT Mobile)

**Branch**: `042-manager-incident-companion` | **Date**: 2026-07-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/042-manager-incident-companion/spec.md`

## Summary

A manager opens Claude on their phone, asks "what's going on with Acme 42?", and gets a short, role-appropriate, honestly-hedged brief: impact, severity, how long, whether it is contained, who is on it, what is waiting on a decision, what we still do not know, and a paragraph they can safely forward. The same connector works from Claude desktop and ChatGPT mobile.

**This supersedes feature 030**, which built a remote MCP gateway that has never run in any environment: it is default-off and returns 404 on live dev, and its OAuth path resolves every endpoint from `KEYCLOAK_URL`, while dev deliberately runs without Keycloak (035) on native email+password (037) and prod has never been applied. 042 absorbs 030's code in place — its four read tools keep their names, its read-only gate and registration policy are kept — and replaces the authorization design, the identifier scheme, and the never-exercised delivery.

**The load-bearing change is authentication.** Landfall becomes the **OAuth 2.1 authorization server for its own MCP resource**, using the authorization-server implementation already inside the `@modelcontextprotocol/sdk` dependency (`mcpAuthRouter`, `requireBearerAuth`, `OAuthServerProvider`, `OAuthRegisteredClientsStore`). Landfall implements only the two application seams — a clients store over Prisma, and a provider whose `authorize()` **redirects the manager into the existing web app to sign in with whatever method that organization already uses**. That delegation is the whole trick: the connector inherits native email+password on dev, an enterprise IdP where one exists, and anything added later, without a line of connector code changing. `KEYCLOAK_URL` leaves the connector's code path entirely.

**The credential it mints is deliberately narrower than a session**: a different signing key (`MCP_TOKEN_SECRET`), a different audience (`landfall-mcp`), 30-minute lifetime, pinned to one organization and one resource URL, carrying only the scopes the human ticked, revocable by grant, and refused by every other interface in the platform. Without that, one consent tap on a self-registered third-party client would yield a full API session on a public endpoint.

**The brief is a deterministic projection — the connector invokes no model.** Every element carries one of three classifications: `established` (a recorded fact about the event log, or a claim admitted by 034's gate), `working-theory` (asserted, not corroborated — shown only in a separately labelled section with 034's own shortfall text), or excluded (quarantined by 029 — removed entirely). Only established elements reach impact, severity, containment, ownership, and the stakeholder paragraph. When 034's gate is off — its shipped default — nothing is established on corroboration grounds and the brief says so: **disabling a safety mechanism makes the brief more cautious, never less.**

**Enabling it on live dev and verifying it from real Claude mobile, Claude desktop, and ChatGPT mobile is a user story (US5), not a follow-up** — because the one lesson of 030 is that a never-enabled internet-facing surface is indistinguishable from an unbuilt one.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: NestJS 11 (`apps/core-api`, rewritten `McpGatewayModule`); **`@modelcontextprotocol/sdk` 1.29.0 — already a dependency**, now also for its `server/auth/*` authorization server (`mcpAuthRouter`, `requireBearerAuth`, `OAuthServerProvider`, `OAuthRegisteredClientsStore`) and its transitive `express-rate-limit`; `jose` (token sign/verify, already used by `libs/auth`); `@landfall/persistence` (`withTenant` RLS, Prisma); `@landfall/vetting` (`projectClaims`, `decideAdmission`, `excludeQuarantined`); `@landfall/edge-consolidation` (`projectActivitySummary`); `@landfall/oncall` (`projectRoster`, `joinStates`); `@landfall/dual-track` (track projections); `@nestjs/throttler`; the existing audit interceptor. **No new third-party package is added.**
**Storage**: PostgreSQL. **Three new tables** (`McpOAuthClient`, `McpAuthorizationCode`, `McpGrant`) in migration `0018_mcp_oauth` — this is an honest change from 030, which claimed none but also had Keycloak holding the state. All incident reads remain projections of the existing event store; no incident data is copied.
**Testing**: Jest unit tests for the pure `libs/mcp-gateway` (capability catalog is read-only apart from the one scoped write; reference resolution and disambiguation; the three-way confidence classification; fail-safe degradation with the gate off; determinism of the brief; registration-policy rejections; redaction asserting no UUID-shaped string escapes). Testcontainers integration in core-api for the authorization flow, tenant isolation, credential cross-use refusal, revocation, and the scope gate on acknowledgement. **Live verification against dev** is a first-class deliverable (US5), including the 8-case refusal battery and the three-client matrix.
**Target Platform**: Linux containers; today one t4g.small in a public subnet behind Caddy (035); designed to run as multiple stateless replicas.
**Project Type**: Web application — NestJS services + React SPA in one monorepo. This feature is backend + one new SPA screen (the consent screen) + one war-room affordance + Terraform/Caddy config.
**Performance Goals**: A manager reaches a brief within 60 s of picking up their phone (SC-003); connection completes in under 3 minutes (SC-001); one bounded timeline read per request rather than 030's three unbounded ones.
**Constraints**: 0 model invocations while producing a brief and 0 variance across repeats (SC-006); 0 cross-organization leakage (SC-009); 0 connector credentials accepted elsewhere in the platform (SC-010); 0 state-changing capabilities beyond acknowledgement (SC-007); revocation effective within 5 minutes (SC-012); 0 raw identifiers in any response (SC-013); 0 secrets in responses or logs (SC-014); 8/8 refusal battery against the **live** endpoint (SC-016).
**Scale/Scope**: Very low request volume (a manager checking a phone). The design constraint is not throughput, it is that this is a public, unauthenticated-until-proven surface on a shared process.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — result unchanged.*

- **I. Buy/Adopt Over Build — Core-Only**: **PASS.** The one infra-shaped capability this feature needs — a full OAuth 2.1 authorization server with metadata discovery, PKCE validation, dynamic client registration, and revocation — is **adopted** from the MCP SDK already in `package.json`, not written (research D2). Landfall implements only the two seams that must be application-specific: who the user is (delegated to the existing sign-in) and what the credential means. Everything else is reuse: `jose`, the RLS path, `@nestjs/throttler`, Caddy, the audit interceptor, and the vetting/on-call/dual-track/edge projections. **No new package is added.** Buy-vs-build table in research.md.
- **II. Security & Multi-Tenant Isolation**: **PASS — and this is the centre of the feature**, because it is a public, internet-facing authentication surface. Controls: (1) default-deny on every request, with the standard authorization challenge and no data (FR-009); (2) tenant and per-incident visibility re-derived from membership records under `withTenant` RLS **plus an explicit tenant filter** on every query — never from a token claim (FR-010, and see the dev-RLS risk below); (3) the connector credential is cryptographically and semantically distinct from a session credential and is refused everywhere else (FR-008, SC-010); (4) registration is pinned to one safe shape, capped, expiring, rate-limited, and independently disableable (FR-006/FR-007); (5) consent is taken on a Landfall-controlled screen with the client's self-declared name shown as unverified (FR-005); (6) refusals do not leak existence (FR-011); (7) three-layer rate limiting (research D12); (8) all content returned as untrusted data (FR-045); (9) no secrets in responses or logs (FR-014); (10) everything audited (FR-042); (11) a one-action kill switch (FR-039).
- **III. Built for Scale & Statelessness**: **PASS.** No server-side session authority: access tokens are self-contained and every request re-derives scope from the database, so any replica serves any request. The three new tables are shared external state, not instance state. The one deviation from 030's claim — that there is now durable state at all — is recorded honestly rather than hidden.
- **IV. Event-Sourced Truth & Immutable Auditability**: **PASS.** Every read is a projection of the incident timeline; the connector keeps no independent copy (FR-043). The one write is a single appended, attributed event (FR-036/FR-037). Consent decisions, connections, revocations, and every capability invocation produce audit records (FR-042). Provenance is preserved through the confidence classification, which is itself derived from the event-sourced admission and quarantine projections.
- **V. Human-in-the-Loop**: **PASS, with one narrow exception designed in.** The connector is read-only apart from `acknowledge_incident`, which requires a scope the human granted explicitly for that specific application, is members-only, is rate-limited, changes no incident state, and only records that a named human is aware (research D15). Every other action — approving a remediation, changing severity or lifecycle, paging, notifying — is unreachable and remains behind the war room's existing approval gate with a dry-run preview (FR-035/FR-038). The honest counter-argument (an agent holding the scope could acknowledge unasked) is recorded in research D15 and the story is P3 and independently droppable.
- **VI. Monorepo & NestJS Discipline**: **PASS.** Pure logic (capability catalog, dispatch, reference resolution, brief projection, confidence classification, registration policy, redaction) in `libs/mcp-gateway`; wiring in a NestJS module in `apps/core-api` reusing existing Guards, the throttler guard, the audit interceptor, and the tenant path. The adopted auth router mounts as an Express handler on the existing Nest HTTP server, as 030's transport already does.
- **VII. Spec-Driven, Test-Backed**: **PASS.** specify → clarify → plan → tasks → analyze. Contracts published under `contracts/`. The pure lib gets unit gate tests for every safety invariant; core-api gets Testcontainers integration for the authorization and isolation gates; and — the correction for 030 — **live verification against the real deployment from three real clients is a user story with acceptance criteria**, not a deployment footnote.

**Result: PASS — no violations; Complexity Tracking not required.**

Two things that look like violations and are not, recorded so a reviewer does not have to re-derive them:

- **"Landfall is building an authorization server"** — it is not. It is implementing two adapter interfaces against a library that ships the protocol. The alternative that would be a violation is hand-rolling the endpoints, which research D2 rejects explicitly.
- **"Three new tables contradict 030's no-new-tables property"** — 030 had no tables because Keycloak held that state. Removing the Keycloak dependency necessarily moves that state here. This is the honest cost of D2 and is stated rather than elided.

## Project Structure

### Documentation (this feature)

```text
specs/042-manager-incident-companion/
├── spec.md              # Feature specification (6 user stories, 46 FRs, 18 SCs, 14 clarifications)
├── checklists/
│   └── requirements.md  # Spec quality checklist + feature-specific gates
├── research.md          # Phase 0 — D0 (what was verified about 030) … D16 (defects to fix)
├── plan.md              # This file
├── data-model.md        # Phase 1 — three new tables + the derived view shapes
├── contracts/
│   ├── mcp-capabilities.md   # The advertised capability catalog + argument/result shapes
│   ├── oauth.md              # The authorization-server surface + the trust boundary
│   └── manager-brief.md      # The brief's field-by-field composition + confidence rules
├── quickstart.md        # Phase 1 — connect from each client; the live verification runbook
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
libs/mcp-gateway/                          # ABSORBED from 030 — pure, framework-free
├── src/
│   ├── types.ts                           # REWRITTEN — incidentRef/displayId replace raw incidentId;
│   │                                      #   ManagerBriefView, PendingDecisionView, Confidence
│   ├── tools.ts                           # EXTENDED — 6 reads + 1 scoped write; isReadOnlyTool kept
│   │                                      #   as the single write gate, plus requiredScope per tool
│   ├── mapping.ts                         # EXTENDED — dispatch + reference resolution + scope gate
│   ├── brief.ts                           # NEW — the deterministic manager-brief projection
│   ├── confidence.ts                      # NEW — established / working-theory / excluded classifier,
│   │                                      #   incl. the recorded-fact carve-out and gate-off degradation
│   ├── incident-ref.ts                    # NEW — human-readable reference parsing + disambiguation
│   ├── registration-policy.ts             # RENAMED from oauth.ts — enforceSafeRegistration kept;
│   │                                      #   the two Keycloak metadata builders DELETED
│   ├── redact.ts                          # STRENGTHENED — asserts no UUID-shaped string escapes
│   └── index.ts
└── test/                                  # EXTENDED — 030's four gate tests kept

apps/core-api/src/mcp-gateway/             # ABSORBED from 030 — the NestJS wiring
├── mcp-gateway.controller.ts              # REWRITTEN — mounts the SDK auth router; the transport
│                                          #   route keeps its shape; adds the consent-decision route
├── mcp-gateway.service.ts                 # REWRITTEN auth half / KEPT dispatch half
├── oauth-provider.ts                      # NEW — implements OAuthServerProvider
├── oauth-clients.store.ts                 # NEW — implements OAuthRegisteredClientsStore over Prisma
├── mcp-token.service.ts                   # NEW — mint/verify/rotate/revoke the connector credential
├── incident-reader.ts                     # EXTENDED — manager projections; bounded reads (D16.3)
├── manager-brief.service.ts               # NEW — assembles the brief from the existing projections
├── assistants.controller.ts               # NEW — session-guarded GET/DELETE /me/assistants
├── mcp-throttle.guard.ts                  # KEPT — per-identity throttle, keyed on the token sub
└── mcp-gateway.module.ts                  # EXTENDED — same default-OFF register() gate

libs/auth/src/
├── mcp-token.ts                           # NEW — verifyMcpAccessToken (distinct key + audience)
└── index.ts                               # EXTEND — export it

libs/persistence/prisma/schema.prisma      # EXTEND — McpOAuthClient, McpAuthorizationCode, McpGrant
libs/persistence/prisma/migrations/0018_mcp_oauth/

libs/config/src/config.schema.ts           # EXTEND — MCP_TOKEN_SECRET, MCP_DCR_ENABLED,
libs/config/src/app-config.service.ts      #   MCP_DCR_MAX_CLIENTS, MCP_CHATGPT_COMPAT,
                                           #   MCP_ACCESS_TOKEN_TTL, MCP_REFRESH_TOKEN_TTL

apps/web/src/
├── app/routes.ts                          # EXTEND — ?connectAssistant=1 route + href builder
├── pages/ConnectAssistantPage.tsx         # NEW — the consent screen (client name shown UNVERIFIED)
├── features/settings/ConnectedAssistants.tsx  # NEW — list + revoke connected assistants
└── features/warroom/ConnectAssistantAction.tsx # NEW — "connect your assistant to this incident"

apps/core-api/test/integration/
└── mcp-gateway.integration-spec.ts        # REWRITTEN — authorization flow; cross-tenant denial;
                                           #   session-token-refused-at-connector; revocation;
                                           #   scope gate on acknowledge; no write reachable

deploy/aws/envs/dev/main.tf                # EXTEND — MCP_* env/SSM parameters
deploy/aws/modules/app_instance/templates/Caddyfile.tftpl  # EXTEND — connector rate-limit zone

EDGE_AGENT_INTEGRATION.md / README.md / deploy/aws/README.md  # EXTEND — the connector + runbook
specs/030-mobile-mcp-access/spec.md        # EXTEND — a superseded-by-042 banner at the top
```

**Structure Decision**: Web-application layout, following the repo's established split of pure logic in `libs/*` and thin NestJS wiring in `apps/*`. The connector stays **in `apps/core-api`** — a decision 030 recommended, flagged, and never confirmed, and which research D11 re-derives rather than inherits: the authoritative reads, the membership records, the RLS path, the throttler, and the audit interceptor are all in-process there, and the deployment target is a single small instance under a hard budget cap. The tradeoff (a public surface sharing a process with the main API) is recorded in D11 with its mitigations and is the first thing to revisit if the endpoint ever carries real traffic. The local stdio bridge (`libs/edge-bridge`, feature 012) is **unchanged** and remains the engineer's write-capable laptop path.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| **Landfall now owns an authorization server's correctness** on a public endpoint | A flaw is a tenant-data breach | Protocol layer is library code (D2); the credential is narrow, short-lived, resource-pinned and revocable (D3); registration is pinned and capped (D4); the 8-case refusal battery runs against **live**, not just CI (SC-016); one-action kill switch (FR-039) |
| **RLS is inert on dev** — `DATABASE_URL` uses the Postgres superuser, so the explicit tenant filter is the *only* isolation there, not a redundancy | SC-009's defense-in-depth is single-layer on the one environment we can verify against | Every query carries an explicit tenant filter **and** runs under `withTenant`, stated as a requirement not a habit (research D16.4). **The durable fix — a non-superuser application role on dev — is out of scope here and is a live open risk**; it should be raised in `specs/OPEN-WORK.md` |
| **Client behaviour is unknown** — what Claude mobile, Claude desktop, and ChatGPT mobile actually require is not knowable from documentation alone | The feature could be "done" and still not connect | US5 discovers it by observation against live before the feature is called done; D14's compatibility aliases exist precisely to absorb a surprise without widening the surface |
| **Consent phishing** — a malicious self-registered client with a plausible `client_name` | A manager approves a connection they did not intend | `client_name` is displayed as **unverified** attacker-supplied text (FR-005); redirect host is shown; scopes are itemised and `mcp:ack` defaults unchecked; connections are listable and revocable (FR-012) |
| **The manager's assistant renders labels unfaithfully** and states a working theory as fact | The exact harm this feature exists to avoid | The platform controls the payload and the instructions and does both (FR-018/FR-025); the residual is stated in the spec's Assumptions and scoped out of SC-004 rather than claimed away |
| **The brief is useful only if 034's gate is on**, and it ships off | Managers get a brief full of "not established" and stop using it | The recorded-fact carve-out (D8) means the manager questions that matter most — how bad, how long, who, what's blocked — are answerable with the gate off; only cause and impact attribution degrade |
| **Public surface shares a process with the main API** | Larger blast radius for a defect | Config-gated, tighter-throttled, read-only apart from one scoped append; recorded in D11 as the first thing to revisit under real traffic |
| **Three new tables on a feature that also claims statelessness** | Schema growth and a migration on a live database | Three small tables, one migration, no incident data; grants and codes are short-lived and swept |
| **`envs/prod` has never been applied** | The prod path for this feature is written but unverifiable, like every feature since 035 | Out of scope to fix; stated so it is not mistaken for verified. US5 targets dev, which is the only applied environment |

## Complexity Tracking

> No Constitution Check violations — section intentionally empty.
