# Phase 0 Research: Heartbeat Registration + Ping Endpoint

## R1: Storage shape

**Decision**: A new Prisma model `Heartbeat` — tenant-scoped, RLS-protected (`FORCE ROW LEVEL SECURITY`, identical shape to `voice_recordings` migration `0027` and `integration_configs` migration `0017`), with columns `id`, `tenantId`, `name`, `expectedIntervalSeconds`, `graceSeconds`, `lastSeenAt` (nullable), `createdAt`, `updatedAt`. A unique constraint on `(tenantId, name)`.

**Rationale**: A heartbeat is ordinary mutable tenant configuration + current state (like an integration connection), not an immutable append-only fact — the spec explicitly requires idempotent, non-accumulating last-seen tracking (FR-010), which rules out an event-sourced timeline entry per ping. A dedicated table (rather than reusing `integration_configs`'s `(tenant, integration, connection)` shape) is needed because a tenant can register an arbitrary number of independently-named heartbeats, which doesn't fit the "one row per provider connection" shape `integration_configs` was built for.

**Alternatives considered**:
- Folding heartbeats into `integration_configs` with `integrationId = 'heartbeat'` and `connectionId = <heartbeat name>` — rejected: `integration_configs` rows are provider *configuration* (secrets, health), and a heartbeat has neither; overloading the table would strain its existing meaning and its `configWithSecrets` read path for no benefit.
- An event-sourced `heartbeat.pinged` timeline event per ping, projecting last-seen from the latest event — rejected explicitly by the spec (FR-010, Edge Case "a burst of many pings... does not record unbounded per-ping history") and by the epic's own "Done when" bullet ("Ping flood / replay cannot inflate cost").

## R2: Ping authentication

**Decision**: Reuse the existing per-tenant ingest-token concept — `Organization.triggerIngestTokenHash`, the same SHA-256-hash-at-rest field and comparison already used by `POST /triggers`'s `IngestTokenGuard` (`apps/core-api/src/triggers/ingest-token.guard.ts`) — but adapt the guard rather than reuse it verbatim, because the routes differ in shape: `POST /triggers` has no tenant in its path and *derives* the tenant by finding which organization's `triggerIngestTokenHash` matches the presented token; the heartbeat ping route (`POST /o/:slug/heartbeats/:name/ping`) already names the tenant in its path, so the check is "does the presented token hash match *this* tenant's `triggerIngestTokenHash`?" — a lookup by slug first, then a constant-shape comparison, not a table scan for a match.

**Rationale**: The story's own body says "same ingest-token posture as `POST /triggers`" — reusing the *token* (one ingest credential per tenant, already provisioned, already rotatable) is the point; a new heartbeat-specific token family would be a second credential per tenant for no product benefit and would violate FR-008/FR-009's "no oracle" requirement twice over (two token surfaces to distinguish rather than one).

**Alternatives considered**:
- A brand-new `heartbeatIngestTokenHash` field, independent of the trigger-ingest token — rejected: doubles the credential-rotation surface for an admin with no corresponding requirement in the story; the epic explicitly asks for the *same* posture, not an equivalent one.
- Deriving the tenant from the token alone (mirroring `POST /triggers` exactly) and dropping `:slug` from the path — rejected: the story's own acceptance criteria fix the route shape as `/o/:slug/heartbeats/:name/ping`; changing that is out of scope for a planning decision.

## R3: No-oracle rejection (FR-008/FR-009)

**Decision**: The ping handler validates, in cost-ascending order: (1) presented-token format, (2) token hash match against the named tenant's `triggerIngestTokenHash`, (3) heartbeat name exists for that tenant — and on failure at *any* of these three steps, returns the exact same response shape/status (a generic 401/404-indistinguishable rejection, mirroring the "byte-identical rejection" convention already established by feature 040's SNS endpoint and feature 054's ingest hardening).

**Rationale**: FR-008/FR-009 explicitly require that an invalid token and an unknown heartbeat name be indistinguishable — otherwise the endpoint becomes an oracle an attacker can use to enumerate valid heartbeat names once they've guessed or leaked a tenant's token. This mirrors an established pattern already used twice elsewhere in this codebase (SNS signature+ARN check, opsgenie webhook secret check).

**Alternatives considered**: Returning a 404 specifically for an unknown heartbeat name (more RESTful) — rejected by the spec's own FR-009, which is explicit about this codebase's established security posture on ingest endpoints.

## R4: Admin gating

**Decision**: Registration/list/update/delete endpoints reuse the existing `SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('admin', { objectType: 'organization', param: 'slug' })` chain, identical to `apps/core-api/src/integrations/integrations.controller.ts`.

**Rationale**: This is the established, already-audited admin-gate pattern for exactly this shape of tenant configuration (per-organization, admin-only CRUD) — no new authorization primitive needed (Principle I).

## R5: Rate limiting

**Decision**: `@nestjs/throttler`'s existing `ThrottlerGuard`, applied to the ping endpoint the same way `session-throttle.guard.ts`/`mcp-throttle.guard.ts` apply it elsewhere, tuned to a per-tenant-token (not per-IP) key so one noisy heartbeat cannot exhaust another tenant's ping budget.

**Rationale**: FR-011 and SC-004 require cheap-rejection-first + no cross-tenant degradation; `@nestjs/throttler` is already the adopted rate-limiting building block (Principle VI: "Use the framework's building blocks... rate limiting").

## Summary of resolved unknowns

No `NEEDS CLARIFICATION` markers remain. Technical Context is fully resolved from existing codebase patterns (TypeScript/NestJS, Prisma/Postgres with RLS, `@nestjs/throttler`, `PoliciesGuard`).
