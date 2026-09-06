# Quickstart: Data Source SDK

How to verify each user story locally and on the deployed environment. Every step names the
command or page; nothing here needs a vendor account except the deployed check in step 6.

## 0. Prerequisites

```bash
pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate
# apply the new migration to the local db-push database (never db push --accept-data-loss)
pnpm prisma db execute --file libs/persistence/prisma/migrations/0057_source_installs/migration.sql --schema libs/persistence/prisma/schema.prisma
LANDFALL_FAKE_SOURCE=1 PORT=3002 pnpm nx serve core-api
```

## 1. Unit, conformance and guard tests

```bash
pnpm nx test signals            # conformance for every bundled plugin + fake + window/kind specs
pnpm nx test dashboard-engine   # widget planner with shape adapters and raw fallback
pnpm nx test diagnosis-agent    # discover_* through kinds; codegen picks by kind
pnpm nx test mcp-gateway        # the two connector tools, incident pinning
pnpm nx test edge               # daemon verbs + tool server
pnpm nx test signals --testFile no-vendor-parsing   # SC-003 guard
```

## 2. Protocol contract and reference server

```bash
pnpm nx run signals:gen-protocol         # regenerates source-protocol.openapi.yaml; git diff must be empty
pnpm nx test signals --testFile protocol # zod ⇄ proto drift check, http and grpc reference-server conformance
node dist/libs/signals/protocol/reference-server.js --http 8787 --grpc 8788   # a runnable example
```

## 3. Local harness end to end (US2, US3, US6)

```bash
pnpm nx run diagnosis-agent:local-harness -- --scenario=cloudfront-5xx --with-fake-source
```
Expected: the report shows `discover_metrics` and `discover_log_groups` reaching both `cloudwatch`
and `fake`, a chart widget built from `fake` via `toSeries`, a log widget from `fake` via
`toEntries`, and the `checks/sdk.ts` block green.

## 4. Joining agent (US1)

```bash
# in the harness org, mint a share link from the web (Incident → Share with an agent), then:
landfall-edge acp   # or: landfall-edge mcp-serve, attach any MCP client
# call join_war_room <link>, then get_signal_catalog, then query_signals {source:'fake', operation:'rangeQuery', params:{expr:'cpu'}}
```
Expected: the catalog lists `cloudwatch` and `fake` with kinds; the query returns the raw
envelope; Settings → Audit shows `signals.invoke` with the agent instance as actor.

## 5. Remote source (US4)

1. Start the reference server (step 2).
2. Settings → Integrations → Remote source: base URL `http://localhost:8787`, transport HTTP,
   token `dev-token`. Test connection → Connected; the panel shows the captured capabilities.
3. Open an incident; in Beacon's opening prompt the `remote` source appears with its operations.
4. `curl -X POST http://localhost:3002/triggers -H "Authorization: Bearer <ingest token>" -d
   '{"landfallSource":"remote","connectionId":"default","title":"ref alert","severity":"sev3"}'`
   opens an incident attributed to the remote connection.

## 6. Marketplace (US5)

Settings → Marketplace: uninstall `Sentry` (no connection) → its card disappears from
Integrations and from `GET /o/:slug/plugins`; reinstall → returns. Try to uninstall `AWS`
while a connection exists → refused with the connection count.

## 7. Deployed walkthrough (operator)

On `app.landfalls.ai`, repeat steps 5 and 6 against the operator organization, capture the
screenshots for `apps/docs/public/images/remote-source/`, and record the run in
`verification-deployed-<date>.md` in this directory.
