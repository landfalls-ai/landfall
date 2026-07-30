# Contracts: First-Run Guided Demo

Two genuinely new core-api endpoints. Everything else the wizard needs is an EXISTING endpoint reused
unmodified (listed at the bottom for completeness).

## New: `GET /o/:slug/demo`

Returns the tenant's current guided-demo incident, if any, so the web app can decide whether to show
the wizard on load (e.g. after a page refresh mid-wizard).

**Auth**: session-guarded, same as other `/o/:slug/*` routes (member of `:slug`).

**Response `200`**:

```jsonc
{
  "incidentId": "uuid",
  "status": "active" | "archived"
}
```

**Response `404`**: no demo incident exists for this org (e.g. seeding failed best-effort at org creation — the web app falls back to not showing the wizard rather than blocking onboarding).

## New: `POST /o/:slug/demo/:incidentId/finish`

Archives the guided-demo incident (FR-012). Called by the wizard on completion (US4) or on explicit skip.

**Auth**: session-guarded member of `:slug`, and `:incidentId` must be that org's demo incident (404 otherwise — same shape as every other tenant-scoped incident route).

**Request body**:

```jsonc
{ "reason": "completed" | "skipped" }
```

**Behavior**: appends `{ type: 'status.changed', payload: { status: 'archived', reason } }` via the existing `IncidentsService.appendEvent()` (optimistic concurrency, same as any other timeline append — no new persistence mechanism).

**Response `204`**: no body.

## Reused, unmodified

| Endpoint | Existing owner | Role in this feature |
|---|---|---|
| `POST /o/:slug/incidents/:incidentId/edge/share-link` | `apps/core-api/src/edge/edge.controller.ts` | Mints the agent-join link the wizard's `ConnectAgentStep` displays — same call the war room's existing "Share" action makes. |
| `GET /o/:slug/incidents/:incidentId/edge/presence` | `apps/core-api/src/edge/edge.controller.ts` | Polled by `ConnectAgentStep` to detect "agent connected" (non-empty roster ⇒ connected) — research.md Decision 4. |
| `GET /o/:slug/incidents/:id/events` | `apps/core-api/src/incidents/incidents.controller.ts` | Timeline read, used by the war-room UI as usual once the investigation starts. |
| `POST /o/:slug/incidents/:incidentId/edge/redeem` | `apps/core-api/src/edge/edge-join.controller.ts` | The coding agent's own MCP client calls this when the user pastes the share link — same 021 flow, zero changes. |

## External, non-core-api contract: LocalStack health

**Not proxied through core-api.** The wizard's `ConnectLocalStackStep` fetches directly, client-side:

```
GET https://sandbox-dev.landfalls.ai/_localstack/health
```

This is LocalStack's own built-in endpoint (unauthenticated, public by construction — research.md
Decision 2/3). A `200` with the expected `services` map is treated as "the shared sandbox is reachable."
Rate-limited at the Caddy layer (20 req/10s per IP) same as every other public route on this instance.
