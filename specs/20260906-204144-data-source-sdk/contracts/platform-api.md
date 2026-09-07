# Contract: platform routes and agent tools added by this feature

All routes are under the existing guards; nothing opens a new credential family.

## Signals

| Route | Guards | Change |
|---|---|---|
| `GET /o/:slug/plugins` | `SessionAuthGuard`, `PoliciesGuard(member)` | unchanged; entries now carry `kinds` and descriptors carry `kind`/`canonical`; uninstalled sources are omitted |
| `GET /o/:slug/incidents/:id/plugins?agentInstanceId=` | same + live `SignalsProxyGrant` when `req.user.edge`; refused on a resolved incident | **new**: the incident-scoped catalog for joining agents |
| `POST /o/:slug/incidents/:id/plugins/:source/invoke` | unchanged | body unchanged; new denial reasons `not-installed`, `kind-not-declared`, `unknown-operation` |

Catalog entry (`ConnectedPlugin`): `{ source, connectionId?, label?, accountId?, contextHint?,
kinds: SourceKind[], operations: OperationDescriptor[] }`.

## Marketplace (admin)

| Route | Guards | Body / result |
|---|---|---|
| `GET /o/:slug/marketplace` | `SessionAuthGuard`, `PoliciesGuard(admin)` | `{ listings: MarketplaceListing[] }`; members may `GET` (relation `member`) but the install routes require `admin` |
| `POST /o/:slug/marketplace/:id/install` | admin | `{ installed: true }`; audited |
| `POST /o/:slug/marketplace/:id/uninstall` | admin | `{ installed: false }` or `409 { reason: 'has-connections', connectionCount }`; audited |

`MarketplaceListing`: `{ id, name, kinds, transport: 'hosted' | 'bundled', docsPath?, installed,
connectionCount, changedAt?, changedBy? }`.

## Integrations (existing routes, one new adapter)

`remote-source` appears in `GET /o/:slug/integrations` with `configSchema.fields`:
`baseUrl` (url, required), `transport` (select `http|grpc`, required), `bearerToken` (secret),
`clientCert` (secret), `clientKey` (secret). `POST /o/:slug/integrations/remote-source/health-check`
runs health + capabilities; `configure` stores capabilities in `nonSecrets`.

## Triggers

`POST /triggers` (ingest token) accepts `SourceTriggerPayload` (see `source-protocol.md`) as the
last, narrowest branch of the sniff chain; the connection must exist, be installed and be
connected, checked in `TriggersService.ingestAutomated` (422 + `trigger.rejected` otherwise).
`TriggerSourceSchema` gains `'remote'`. `HealthResult` gains optional `data`.

## Edge tool server (`landfall-edge mcp-serve`)

| Tool | Input | Output |
|---|---|---|
| `get_signal_catalog` | `{}` | `ConnectedPlugin[]` for the joined incident |
| `query_signals` | `{ source, operation, params?, connection?, account? }` | `RawResult` |

Daemon IPC verbs `signals.catalog`, `signals.query` (`TOOL_VERBS`; they await the network).

## Hosted manager connector (`libs/mcp-gateway`)

| Tool | Scope | Notes |
|---|---|---|
| `get_signal_catalog` | `mcp:read`, incident-scoped session only | reader → `SignalsService.listPlugins` |
| `query_signals` | `mcp:read`, incident-scoped session only | reader → `SignalsService.invoke` with attribution `mcp-grant:<grantId>` |

## CLI (follow-up PR in `landfalls-ai/landfall-cli`)

Same two tools, same two routes, using the CLI's existing edge session and agent instance id.
