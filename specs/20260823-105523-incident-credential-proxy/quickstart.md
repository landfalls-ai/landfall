# Quickstart: Per-Incident Credential Proxy

Manual/local verification once implemented — mirrors the existing `pnpm dev:up` +
`pnpm nx serve core-api` local loop (`CLAUDE.md`), no new local infra required since this
feature adds no new datastore.

## 1. Connect an integration and open an incident

Standard onboarding flow already in place (e.g. connect the local Grafana/Loki compose
services per their own docs pages). Declare an incident so a war room exists.

## 2. Edge Bridge path

1. `landfall serve` (or the `join_war_room` MCP tool already used interactively) to join
   the incident as an investigator.
2. Call the new `signals/query` route (or its MCP tool wrapper) for a connected source,
   e.g. `{ source: 'loki', operation: 'queryRange', params: { query: '{app="core-api"}' } }`.
3. Confirm the response is the plugin's raw envelope, and that no credential material
   appears anywhere in the request/response the investigator's own client can see.
4. Call `leave`. Confirm a repeat query is denied (`out-of-scope`).

## 3. Connector path

1. Complete the OAuth connector flow for the org, incident-scoped (`incidentId` set on the
   resulting `McpGrant`, per existing feature 042/030 behavior).
2. Call `query_signals`. Confirm it succeeds and produces an Access Event.
3. Resolve the incident. Confirm the grant's `revokedAt` gets set within ~60s (SC-003) and
   a repeat `query_signals` call is refused.

## 4. Audit verification

Query `audit_log_entries` for `action = 'signals.proxy.query'` and confirm every row's
`metadata` names both the human and the agent/tool, per `data-model.md`'s Access Event
shape — independent of any other feature, per `spec.md` User Story 2's own independent test.

## 5. Regression coverage

`pnpm nx run-many -t test:integration` — this feature's own contract tests
(`contracts/incident-signals-proxy.md`) join the existing Testcontainers suite (Postgres +
Redis + NATS + OpenFGA + MailHog) rather than requiring new infrastructure.
