# Research: Per-Incident Credential Proxy for War-Room Investigators

**Feature**: `specs/20260823-105523-incident-credential-proxy`
**Purpose**: Resolve every open question from `spec.md` against the *actual* source in this
repo before design, per Constitution v1.3.0's mandatory senior review — a plan whose reuse
claims aren't source-verified is exactly what that gate exists to catch.

## Headline finding

This is **not** a green-field credential proxy. Landfall already has one (feature 002/046),
already read-only, already tenant-isolated, already never exposes raw credentials to a
caller. What it does **not** yet do is reach the *edge/MCP* investigator surface at all — an
external investigator (a human's own coding agent, joined via `mcp__landfall__*` tools) today
has **zero** platform-mediated path to a connected integration. If they want live infra data
mid-incident, they have no choice but to reach for their own separately-held local
credentials — which is exactly the risk the spec exists to close. The actual gap is narrower
and more concrete than "build a proxy": **extend the edge/MCP surface into the existing
proxy, and add incident-lifecycle-triggered revocation, which doesn't exist yet either.**

## D1: Credential resolution — reuse, don't rebuild

**Decision**: Route every new proxied call through the existing
`TenantCredentialResolver` (`apps/core-api/src/signals/tenant-credential-resolver.ts`) →
`TenantPluginRegistry`/`PluginRegistry` (`libs/signals/src/proxy/proxy.ts`,
`libs/signals/src/registry/registry.ts`) chain. This is already: per-`(tenantId,
integrationId, connectionId)`, RLS-scoped (`ConfigStore` reads inside `withTenant`),
cached with a 60s TTL (`CREDENTIAL_CACHE_TTL_MS`), fails closed on an unconfigured/ambiguous/
removed connection, and structurally never returns the credential to a caller — the plugins
hold it in a private field (`libs/signals/src/proxy/proxy.ts`'s own header comment: "the
credentials are held inside the plugins' private fields and are NEVER returned to a caller").

**Rationale**: FR-001/FR-003/FR-007/FR-010 of `spec.md` describe properties this registry
already has. Building a second credential-holding layer would violate Principle I
(Buy/Adopt — here, adopt Landfall's *own* prior work) and create two places raw credentials
are read instead of one.

**Alternatives considered**: A parallel proxy scoped specifically to war rooms — rejected,
duplicates FR-003/FR-010's "no per-provider special-casing" guarantee the existing registry
already provides across 8 plugins (cloudwatch, datadog, coralogix, github, sentry,
prometheus, loki, grafana).

## D2: The capability-token shape already exists — extend it, don't invent a second one

**Decision**: Model the new war-room-scoped proxied call on the existing
`WidgetDataController`/`WidgetTokenService` pattern (`apps/core-api/src/widget-data/`,
feature 046 FR-030/036/041): a short-TTL, signed, scope-limited token whose claims —
never the request body — are the only source of `tenantId`/`connectionId`/scope
(`widget-data.controller.ts`: "There is no assignment from request to scope to get
wrong"). But rather than minting a *second, parallel* token type, reuse the MCP access
token that already exists for edge/MCP callers (`apps/core-api/src/mcp-gateway/
mcp-token.service.ts`): a self-contained HS256 JWT, 30-minute TTL, carrying
`{tid, gid, scope, resource}`, already bound to one `McpGrant` row.

**Load-bearing existing fact**: `McpGrant` (`libs/persistence/prisma/schema.prisma:1297`)
**already has an `incidentId` column** — "Non-null ⇒ this connection may read that ONE
incident only (FR-033)" — from an earlier feature (the remote/edge gateway work). War-room
scoping of the *grant* is not new to build; it already exists for MCP callers. What's new is
(a) a `scopes` value that actually reaches the signals registry, since none currently does,
and (b) revocation triggered by the incident's own lifecycle rather than only by manual
`/revoke` (`assistants.controller.ts`) or passive expiry.

**Rationale**: One token scheme, one verification path, one revocation model — adding a
second JWT type for signals-proxy calls would mean two places to get token verification
right, which Principle VI (framework/pattern discipline) argues against.

**Alternatives considered**: A dedicated `WarRoomSignalsTokenService` mirroring
`WidgetTokenService` exactly — rejected once `McpGrant.incidentId` was found; it would
duplicate scoping data the grant already carries.

## D3: The proxy surface must be added to `edge.controller.ts` — this is the real gap

**Decision**: Add a new proxied-read route family alongside the existing edge routes
(`apps/core-api/src/edge/edge.controller.ts`: `join`, `heartbeat`, `leave`, `contributions`,
`presence`, `summary`, `context/frame`, `context/delta`, `context/search`). Verified by
reading every route on that controller: **none of them touch `@landfall/signals` or the
plugin registry today.** The edge/MCP surface is entirely about the war room's *own* state
(timeline, findings, context bundles) — never a connected integration. This is the concrete
mechanism gap FR-002 and FR-010 close.

**Rationale**: `CLAUDE.md`'s binding integration Definition-of-Done item 2 requires an
integration's read surface to reach the agent through "the existing dynamic discovery
mechanism" — for an *edge*-joined agent, no mechanism currently reaches it at all, dynamic
or otherwise. This feature is what makes that true for the first time for external
investigators, not merely a hardening pass on an existing path.

**Correction — there are two distinct investigator surfaces, not one, and they favor
different pieces of this feature**:

- **Edge Bridge** (`edge.controller.ts`, `/o/:slug/incidents/:incidentId/edge`,
  `SessionAuthGuard` + `PoliciesGuard`, feature 006/012/021/025 — a human's own local
  coding agent, `landfall serve`). Already **path-scoped to one incident**, already tracks
  a per-call `agentInstanceId` distinct from the human's own session (`join`/`heartbeat`/
  `leave`/`contributions` bodies all carry it; the file's own header comment: "humanActorId
  is ALWAYS the verified session subject, never the body"), and **already has a `leave`
  endpoint** the war room's departure event runs through today. This is the natural home
  for the war-room-lifecycle grant/revoke in FR-005/FR-006: `join` is where a per-investigator
  proxy grant should start, `leave` is where it should already end (today it only ends the
  presence/heartbeat state, not any credential access, because there is none yet to end).
- **Connector gateway** (`mcp-gateway.service.ts`, feature 042/030 — the hosted,
  OAuth-granted, ChatGPT-compatible remote MCP surface). Has `McpGrant.incidentId` (D2) but
  no per-agent-instance identity, no `join`/`leave` semantics, and no code path today that
  revokes on incident resolution (D5).

Both are real "investigator" entry points per `PRODUCT_PLAN.md` §6's two-way-MCP
architecture, so FR-002/FR-010 apply to both; the mechanism differs by surface (Edge
Bridge's `join`/`leave` vs. the connector's incident-resolve listener on `McpGrant`), and
Phase 1 design (`data-model.md`) treats them as two call sites onto the *same* underlying
Proxy Grant concept, not two independent features.

## D4: Attribution — extend an existing audit call, don't add a parallel log

**Decision**: Every proxied edge call already funnels through
`McpGatewayService`'s `CallToolRequestSchema` handler (`mcp-gateway.service.ts:262-283`),
which **already** writes an audit entry per tool call: `action: 'mcp.tool.call'`,
`actorId: scope.sub` (the authorizing human), `metadata: { tool: name, slug, grantId:
scope.grantId }`. Extend this exact call site (or its new signals-route sibling) to add
`agentClientName`/`agentClientVersion` (from the MCP `initialize` handshake's
`clientInfo`, not currently captured anywhere) plus `source`/`operation`/`connectionId`/
`incidentId` to `metadata`, and set `outcome: 'denied'` on a scope/incident/expiry failure
using the `AuditOutcome` enum value that already exists
(`libs/persistence/prisma/schema.prisma`: `AuditOutcome { allowed denied }`). `ActorType`
already has an `agent` value alongside `human`/`system`
(`schema.prisma`: `enum ActorType { human system agent }`) — unused by this call site today
because it currently records the authorizing human, not the agent; this feature is what
finally has a reason to set it.

**Rationale**: `AuditService.record` (`libs/observability/src/audit/audit.service.ts`)
already appends to the tamper-evident, hash-chained log (feature 001) via
`computeEntryHash`. FR-009 requires reusing this chain, not a second one — confirmed
buildable with zero schema change beyond populating fields that already exist.

**Alternatives considered**: A dedicated `access_events` table — rejected; `AuditLogEntry`
already carries every field User Story 2 needs (`actorType`, `actorId`, `action`,
`targetType`/`targetId`, `outcome`, `metadata`, hash chain), and a second table would be a
second, weaker audit trail exactly where FR-009 says not to have one.

## D5: Incident-lifecycle revocation is genuinely new work

**Decision**: Add a listener on incident resolution (and on war-room membership
leave) that revokes every `McpGrant` with a matching `incidentId` (`revokedAt = now()`,
the same column `mcp-token.service.ts` already writes on manual revoke and reuse-detected
replay) — and, symmetrically, a matching `userId` filter for the leave case. Verified: no
existing code path sets `revokedAt` from an incident-lifecycle event today (only manual
`/revoke`, token-rotation-replay detection, and passive `expiresAt`). This is the one piece
of this feature with no existing analog to reuse — everything else in D1-D4 is extension of
working code.

**Precision correction (read the actual check, not just its doc comment)**:
`McpGatewayService.resolveScope`'s step 5 ("ACTIVE MEMBERSHIP... departed member loses
access immediately", `mcp-gateway.service.ts:138-181`) reads `tx.membership.findFirst({
tenantId, userId: grant.userId })` — that is **organization** membership, not war-room
participation. A user removed from the org already loses connector access immediately, for
free. A user who is still an org member but has simply left *this specific* war room while
remaining in the org is not covered by step 5 at all today. FR-006's "leaves the war room"
case is therefore still fully new work, layered on top of (not replacing) the existing
org-membership check.

**Rationale**: FR-005/FR-006/FR-011/SC-003/SC-005 all depend on this trigger existing.
SC-012 (an unrelated existing success criterion on the MCP gateway feature) already accepts
a 5-minute revocation propagation window for the *manual*-revoke path — this feature's own
SC-003 (60 seconds) is a tighter bound for the *incident-resolve* path specifically, since
it can key off the same in-process event the incident-resolution code path already emits
rather than a poll.

## D6: Deny, never silently narrow, on a scope mismatch

**Decision**: Reuse `PluginRegistry.invoke`'s existing graceful-degradation contract
(`registry.ts`: never throws; catches into `{ partial: true, error }`) for genuine
provider-side failures, but add a **hard deny before `invoke` is ever called** — same
shape as `WidgetDataController`'s existing `{ status: 403, error: 'out-of-scope' }` — for
every proxy-specific check (grant revoked/expired, incident mismatch, scope missing,
source mismatch). These are structurally different failures and the existing widget path
already keeps them structurally separate; this feature follows the same split rather than
inventing a third response shape.

**Rationale**: FR-007/FR-008 require a real, visible reason on denial, never a partial
success. `WidgetDataController`'s `INVALID_TOKEN`/`out-of-scope`/`409` pattern is the
precedent already in the codebase for exactly this distinction.

## D7: Buy-vs-build

No new external OSS component is introduced. This composes four already-adopted pieces:
JWT capability tokens (`jose`, already a dependency via `mcp-token.service.ts`), the
Prisma-backed grant model, the existing hash-chained audit log, and the existing plugin
registry. Per Principle I, this is exactly the "adopt what's proven, build only the
differentiator" shape — here, the differentiator is the war-room-lifecycle scoping and
blended attribution, not a new credential-handling mechanism.

## Open items carried into Phase 1 design (not spec-level clarifications — implementation choices)

- Exact new edge route shape (`POST /edge/signals/query` vs. folding into an existing
  route) — resolved in `contracts/`.
- Whether `scopes` on `McpGrant` needs a new value (e.g. `signals:read`) or whether the
  existing per-tool catalog gating (`catalogFor(scope.scopes, ...)`) is sufficient by
  adding new tool entries — resolved in `data-model.md`.
