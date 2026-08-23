# Contract: Incident-Scoped Signals Proxy

Two call sites, one enforcement contract. Neither introduces a new credential-handling
mechanism — both route into the existing `TenantPluginRegistry.invoke()`
(`libs/signals/src/registry/registry.ts`), the same call `WidgetDataController` and the
diagnosis agent already make.

## Shared enforcement order (both surfaces)

1. Verify the caller's existing bearer (Edge Bridge session cookie / connector
   `McpAccessToken`) — unchanged, existing guards.
2. Re-read the grant fresh (`EdgeProxyGrant` or `McpGrant`): not revoked, not expired.
3. **Incident still open.** New check, neither surface has it today.
4. **Investigator still present** (Edge Bridge: `EdgeAgentSession.leftAt IS NULL`;
   connector: org membership, already checked by `resolveScope` step 5).
5. `source`/`operation` requested is within what the grant's scope allows.
6. Only then: `TenantPluginRegistry.invoke(source, operation, params, { tenantId, actorId,
   connectionId })`.

A failure at 2-5 is a **hard deny** (`{ status: 403, error: 'out-of-scope' }` shape, matching
`WidgetDataController`'s existing response) — never a partial/degraded success. A failure
inside step 6 (the provider call itself) uses the registry's own existing
`{ partial: true, error }` envelope — that distinction is `research.md` D6.

Every call, allowed or denied, writes one Access Event (`data-model.md`) before returning.

## Surface A — Edge Bridge (`POST /o/:slug/incidents/:incidentId/edge/signals/query`)

New route on the existing `EdgeController` (`apps/core-api/src/edge/edge.controller.ts`),
same guards already on the controller (`SessionAuthGuard`, `PoliciesGuard`,
`RequirePermission('member', ...)`).

```ts
interface SignalsQueryBody {
  agentInstanceId: string; // matches the existing join/heartbeat/leave shape
  source: string;          // e.g. 'grafana', 'loki', 'cloudwatch'
  operation: string;       // one of that source's operations() entries
  params?: Record<string, unknown>;
}
```

Requires an `EdgeProxyGrant` minted at `join` for this `(incidentId, humanActorId,
agentInstanceId)` and still live. Response: the plugin's `RawResult`, verbatim — same
shape every other signals caller already gets, no new envelope.

## Surface B — Connector (new MCP tool, `libs/mcp-gateway/src/tools.ts`)

One new entry in `ALL_TOOLS`, dispatched by `dispatchTool` exactly like every existing tool
(`get_brief`, `search_context`, …), requiring the new `'signals:read'` scope value added to
`McpScopeName` (`libs/mcp-gateway/src/types.ts:234`, currently `'mcp:read' | 'mcp:ack'`).

```ts
{
  name: 'query_signals',
  title: 'Query a connected integration',
  description: "Read from an integration connected to this incident's organization \
(logs, metrics, traces). Never returns a credential; only the requested data.",
  requiredScope: 'signals:read',
  readOnly: true,
  inputSchema: { source: 'string', operation: 'string', params: 'object?' },
}
```

`resolveScope` gains one more check ahead of `dispatchTool` (step 3 above: incident still
open) — everything else in its existing five-step order (`mcp-gateway.service.ts:111-181`)
already applies unchanged, since the grant/tenant/membership checks it performs today are
exactly the checks this surface still needs.

## What neither surface changes

- The plugin catalog itself (`libs/signals/src/plugins/*`) — zero changes; every existing
  and future plugin becomes reachable through both surfaces automatically, satisfying
  `CLAUDE.md`'s "no per-provider special-casing" integration requirement for free.
- `TenantCredentialResolver` — zero changes; credentials are resolved exactly as they are
  for the diagnosis agent and rendered widgets today.
