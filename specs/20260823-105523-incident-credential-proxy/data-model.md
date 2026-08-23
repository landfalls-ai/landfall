# Data Model: Per-Incident Credential Proxy for War-Room Investigators

Every entity below is either an **existing** model extended with new columns/behavior, or
new but composed entirely from existing tables/enums (per `research.md` D1-D6). No new
credential-storage table is introduced anywhere in this model.

## Proxy Grant

Realized as **two existing rows, extended**, not one new table — because the spec's single
"Proxy Grant" concept has two real call sites (`research.md` D3 correction).

### Edge Bridge investigator (`EdgeAgentSession` — existing table backing `join`/`heartbeat`/`leave`)

| Field | Status | Notes |
|---|---|---|
| `incidentId` | existing | Already the path scope (`/o/:slug/incidents/:incidentId/edge`). |
| `humanActorId` | existing | Verified session subject (never client-supplied). |
| `agentInstanceId` | existing | Already distinct per agent process/tool. |
| `joinedAt` / `leftAt` | existing | Presence lifecycle. |
| `proxyGrantId` *(new)* | **new** | FK to a new lightweight `EdgeProxyGrant` row minted on `join`, revoked on `leave` **or** on the incident resolving, whichever comes first. |

### Connector investigator (`McpGrant` — existing table, `libs/persistence/prisma/schema.prisma:1297`)

| Field | Status | Notes |
|---|---|---|
| `incidentId` | existing | Already nullable-optional incident scoping (FR-033, prior feature). |
| `userId` | existing | The authorizing human. |
| `scopes` | existing | Gains one new value: `signals:read` (alongside `mcp:read`/`mcp:ack`, `libs/mcp-gateway/src/types.ts:234`). |
| `revokedAt` | existing | Already the revocation column; **new writer**: an incident-resolution listener sets it for every grant matching `incidentId`, alongside the existing manual-revoke and reuse-detected-replay writers. |

Both rows converge on the same enforcement shape: **live grant + incident still open +
investigator still present** must all hold, checked fresh on every proxied call (never
cached from token claims alone — same discipline `mcp-gateway.service.ts`'s `resolveScope`
already applies to grant liveness and org membership).

## Proxied Access Token

Not a new token *type*. Reuses whichever bearer credential the calling surface already
verifies per request:

- Edge Bridge: the existing session cookie/bearer (`SessionAuthGuard`) plus the request's
  own `agentInstanceId` — no new token to mint.
- Connector: the existing 30-minute HS256 `McpAccessToken` (`mcp-token.service.ts`), whose
  `scope` claim now can carry `signals:read`.

The "short-lived, task-scoped" property FR-003 asks for comes from a narrower place than a
new token: the **query itself** is scoped per-call by the new route handler (source +
operation + params, validated the same way `WidgetDataController` validates
`withinScope(claims, source, operation)` today), not by minting a bespoke token per query.
This mirrors D2's decision not to add a second token scheme.

## Access Event

An `AuditEntryInput` (`libs/observability/src/audit/audit.service.ts`) — no new table.

| `AuditEntryInput` field | Value for a proxied signals call |
|---|---|
| `tenantId` | The org. |
| `actorType` | `'agent'` — the existing enum value (`schema.prisma`: `enum ActorType { human system agent }`), unused by any call site today; this feature is its first real use. |
| `actorId` | The **agent instance id** (Edge Bridge) or **grant id** (connector) — the acting entity, not the authorizing human. |
| `action` | `'signals.proxy.query'` (new action string, same family as the existing `'mcp.tool.call'`/`'mcp.session.established'`). |
| `targetType` / `targetId` | `'integration'` / the source name (`cloudwatch`, `grafana`, …). |
| `outcome` | `AuditOutcome.allowed` \| `.denied` — the existing enum, reused as-is. |
| `metadata` | `{ humanActorId, incidentId, source, operation, connectionId, agentClientName?, agentClientVersion?, denialReason? }` — the blended identity (human + agent) lives here since `AuditEntryInput` has one `actorId` slot, matching how `mcp-gateway.service.ts:281` already puts `{ tool: name, slug, grantId }` in `metadata` rather than trying to fit two identities into `actorId`. |

Appended to the same hash chain feature 001 already computes (`computeEntryHash`) — no
second chain, per D4.

## Connected Integration *(existing, unchanged)*

`TenantCredentialResolver` / `SOURCE_TO_INTEGRATION` (`apps/core-api/src/signals/
tenant-credential-resolver.ts`) — the org-level, credential-holding connection. This
feature adds callers, never a new representation of the integration itself.

## War Room Membership *(existing, unchanged)*

Org `membership` (already re-checked per-request by the connector gateway, D5's precision
correction) plus the Edge Bridge's own join/leave presence state — this feature's new
revocation listeners key off state that already exists; they add no new membership model.

## Entity relationships

```text
Organization ──< Connected Integration (existing)
Organization ──< Membership (existing; org-level, already re-checked per request)
Incident ──< EdgeAgentSession (existing; join/heartbeat/leave)
Incident ──< McpGrant (existing; optional incidentId)
EdgeAgentSession ──1:1── EdgeProxyGrant (NEW — minted on join, revoked on leave/incident-resolve)
McpGrant ── revoked on incident-resolve (NEW listener; grant row itself is existing)
(EdgeProxyGrant | McpGrant) ──< Access Event (AuditLogEntry, existing table, new action string)
```
