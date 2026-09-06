// capture.mjs — one-time, READ-ONLY recording of a real MCP server's `initialize`,
// `tools/list` and one read-only `tools/call`, written to `mcp-grafana-capture.json`
// beside this file. This is the constitution v1.4.0 item-5 capture for the generic MCP
// source (specs/20260906-202137-pluggable-core, research R16): the fixture server
// (`fixture-server.ts`) replays what this script recorded, so the plugin's tests and a
// developer's local run never need a real MCP server or a real Grafana credential.
//
// How the recorded capture was made (2026-09-06):
//   pnpm dev:up                                   # then the observability profile's grafana
//   docker compose -f deploy/docker/docker-compose.yml --profile observability up -d --no-deps grafana
//   <mint a Viewer service-account token in that Grafana (admin/admin, host :3300)>
//   docker run --rm -p 8931:8000 -e GRAFANA_URL=http://host.docker.internal:3300 \
//     -e GRAFANA_SERVICE_ACCOUNT_TOKEN=<token> -e MCP_GRAFANA_SERVER_TOKEN=<bearer> \
//     grafana/mcp-grafana -t streamable-http
//   node libs/signals/test/fixtures/mcp/capture.mjs http://127.0.0.1:8931/mcp <bearer>
//
// Read-only by construction: the only tools/call recorded is one whose annotations carry
// `readOnlyHint: true`, and this script refuses to call anything else. Nothing here writes
// to Grafana; the service-account token used was Viewer-role and revoked after the run.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const [, , urlArg, bearerArg, callToolArg] = process.argv;
const url = urlArg ?? 'http://127.0.0.1:8931/mcp';
const bearer = bearerArg ?? process.env.MCP_BEARER_TOKEN ?? '';
const callTool = callToolArg ?? 'list_datasources';

const client = new Client({ name: 'landfall-capture', version: '0.0.0' });
const transport = new StreamableHTTPClientTransport(new URL(url), {
  requestInit: bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : undefined,
});
await client.connect(transport);

const initialize = {
  serverInfo: client.getServerVersion(),
  capabilities: client.getServerCapabilities(),
  instructions: client.getInstructions?.() ?? undefined,
};

const listTools = await client.listTools();
const target = listTools.tools.find((t) => t.name === callTool);
if (!target) throw new Error(`tool ${callTool} not offered by ${url}`);
if (target.annotations?.readOnlyHint !== true) {
  throw new Error(`refusing to call ${callTool}: not annotated readOnlyHint=true (this is a read-only capture)`);
}
const callResult = await client.callTool({ name: callTool, arguments: {} });
await client.close();

const capture = {
  _note:
    'REAL CAPTURE (read-only) from grafana/mcp-grafana (Streamable HTTP, bearer-authenticated) against the local compose Grafana 11.4.0, recorded by capture.mjs on ' +
    new Date().toISOString() +
    '. Replayed by fixture-server.ts. Do not hand-edit tool shapes; re-run capture.mjs instead.',
  capturedAt: new Date().toISOString(),
  serverUrl: url,
  authenticated: Boolean(bearer),
  initialize,
  toolsList: listTools,
  toolsCall: { name: callTool, arguments: {}, result: callResult },
};

const out = join(dirname(fileURLToPath(import.meta.url)), 'mcp-grafana-capture.json');
writeFileSync(out, JSON.stringify(capture, null, 2) + '\n');
const readOnly = listTools.tools.filter((t) => t.annotations?.readOnlyHint === true).length;
console.log(`wrote ${out}: ${listTools.tools.length} tools (${readOnly} read-only), call ${callTool} ok=${!callResult.isError}`);
