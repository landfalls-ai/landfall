# Clickland for Landfall

Clickland is the land family's observability store (logs, traces and metrics on ClickHouse). This plugin connects a
Landfall organization to it. It is a **preset, not code**: Landfall's core knows nothing about Clickland, and
Clickland speaks only Landfall's generic interfaces.

| Connection | Landfall integration | What a room gets |
|---|---|---|
| `clickland-mcp` | MCP server (`mcp-server`) | Clickland's read-only MCP tools in every room's signal catalog, for Beacon and every agent that joins: `search_logs`, `search_traces`, `histogram`, `count`, `get_trace`, `list_services`, `query_metric`, `list_metrics`, `event_patterns`, `list_alerts`, `search_knowledge`, `list_dashboards`, `get_view`. Clickland marks its writes (`add_note`, `render_view`, `update_view`, `add_panel`, `remove_panel`) as not read-only, so Landfall never offers them. |
| `clickland` | Remote source (`remote-source`) | Clickland's Landfall Source Protocol face (`/v1/*`): metrics and logs shaped as `series` and `entries`, which Landfall's chart, stat, table and log widgets draw; and the connection a Clickland alert names when it opens a room through `POST /triggers` (`SourceTriggerPayload`). Optional: skipped until Clickland serves `/v1/health`. |

A room can also link to a Clickland view, through two generic mechanisms: `links[]` on the trigger payload (shown with
the alert that opened the room) and an `external.view.linked` event posted to an open room. Both open the view in a
new tab; nothing of Clickland is embedded in Landfall. See the remote-source triggering page in Landfall's docs.

## Connect an organization

1. A Clickland API key with the `read` scope (add `notes:write` if flows should write notes):

   ```bash
   curl -s -XPOST http://127.0.0.1:4710/api/keys -H "Authorization: Bearer <a Clickland admin key>" \
     -H 'content-type: application/json' -d '{"name":"landfall","scopes":["read","notes:write"]}'
   ```

2. A Landfall API key of an organization administrator (Settings → API keys).

3. `cp plugins/clickland/.env.example plugins/clickland/.env.local` and fill in both keys. `.env.local` is ignored by
   git; never commit a key.

4. Apply the preset (from the repo root):

   ```bash
   pnpm exec ts-node tools/apply-integration-preset.ts --preset plugins/clickland/preset.json \
     --org <slug> --env-file plugins/clickland/.env.local
   ```

   Each connection is verified against Clickland before it is stored, exactly as in Settings → Integrations, and
   re-running updates the connections in place. `--dry-run` prints what would be sent, with secrets masked.

## Check it

```bash
# The catalog lists the MCP server and its read-only tools.
curl -s -H "Authorization: Bearer $LANDFALL_TOKEN" http://localhost:3001/o/<slug>/plugins

# In an open room, list Clickland's services (core-api is Landfall itself).
curl -s -XPOST -H "Authorization: Bearer $LANDFALL_TOKEN" -H 'content-type: application/json' \
  http://localhost:3001/o/<slug>/incidents/<incident id>/plugins/mcp-server/invoke \
  -d '{"operation":"list_services","params":{},"connectionId":"clickland-mcp"}'
```

## Addresses

- On this machine: `http://127.0.0.1:4710`. Landfall allows plain http and loopback only outside production
  (`INTEGRATIONS_ALLOW_INSECURE_URL=true` in the local `.env`).
- From the OrbStack cluster: `http://clickland-api.clickland-dev.svc.cluster.local:4710`.
