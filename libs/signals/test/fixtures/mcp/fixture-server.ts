// fixture-server.ts — a minimal MCP-over-Streamable-HTTP REPLAY server (pluggable-core
// US4, T085; constitution v1.4.0 item 5). It serves the tools recorded in
// `mcp-grafana-capture.json` (a real, read-only capture from grafana/mcp-grafana against
// the local compose Grafana — see `capture.mjs`) with their captured annotations, and
// replays the one captured `tools/call` result. Nothing here reaches a real Grafana.
//
// Used two ways:
//   * in-process by `test/mcp-source-plugin.spec.ts` and core-api's catalog specs
//     (`startMcpFixtureServer({ port: 0 })`);
//   * standalone via `pnpm nx run signals:mcp-fixture-server` on :8931, so a developer can
//     connect the `mcp-server` integration to http://127.0.0.1:8931/mcp locally with no
//     credential at all (bearer optional: MCP_FIXTURE_BEARER).
//
// Built on the SDK's own server side (a low-level `Server` + the stateless
// `StreamableHTTPServerTransport`, one pair per request, as the SDK documents for
// stateless deployments), not a hand-rolled JSON-RPC responder, so what the plugin's
// client talks to in tests is the same protocol implementation a real server runs.
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/** A tool as the capture recorded it (the MCP `Tool` shape). */
export interface CapturedTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { type: 'object'; properties?: Record<string, unknown>; required?: string[]; [k: string]: unknown };
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  [k: string]: unknown;
}

export interface McpCapture {
  _note: string;
  capturedAt: string;
  initialize: {
    serverInfo?: { name: string; version: string };
    capabilities?: Record<string, unknown>;
    instructions?: string;
  };
  toolsList: { tools: CapturedTool[] };
  toolsCall: { name: string; arguments: Record<string, unknown>; result: CallToolResult };
}

export const CAPTURE_PATH = join(__dirname, 'mcp-grafana-capture.json');

export function loadCapture(): McpCapture {
  return JSON.parse(readFileSync(CAPTURE_PATH, 'utf8')) as McpCapture;
}

export interface FixtureOptions {
  /** 0 picks a free port (tests); the Nx target uses 8931. */
  port?: number;
  host?: string;
  /** When set, every request must carry `Authorization: Bearer <this>` or gets a 401. */
  bearerToken?: string;
  /** Extra tools appended to the captured list (tests use this to add an UNANNOTATED
   * tool and an explicitly non-read-only one, which the real capture does not contain:
   * mcp-grafana annotates every tool). A call to an extra tool echoes its arguments. */
  extraTools?: CapturedTool[];
  capture?: McpCapture;
}

export interface McpFixture {
  url: string;
  port: number;
  capture: McpCapture;
  /** Every tools/call the server received, in order. */
  calls: Array<{ name: string; arguments: Record<string, unknown> }>;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (raw += chunk));
    req.on('end', () => {
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

export async function startMcpFixtureServer(opts: FixtureOptions = {}): Promise<McpFixture> {
  const capture = opts.capture ?? loadCapture();
  const tools: CapturedTool[] = [...capture.toolsList.tools, ...(opts.extraTools ?? [])];
  const extraNames = new Set((opts.extraTools ?? []).map((t) => t.name));
  const calls: McpFixture['calls'] = [];

  const buildServer = (): Server => {
    const server = new Server(capture.initialize.serverInfo ?? { name: 'mcp-fixture', version: '0.0.0' }, {
      capabilities: { tools: { listChanged: false } },
      ...(capture.initialize.instructions ? { instructions: capture.initialize.instructions } : {}),
    });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const name = request.params?.name ?? '';
      const args = (request.params?.arguments ?? {}) as Record<string, unknown>;
      calls.push({ name, arguments: args });
      if (name === capture.toolsCall.name) return capture.toolsCall.result;
      if (extraNames.has(name)) return { content: [{ type: 'text', text: JSON.stringify({ echoed: args }) }] };
      if (tools.some((t) => t.name === name)) {
        return { content: [{ type: 'text', text: `fixture: no replay recorded for tool "${name}"` }], isError: true };
      }
      throw new Error(`Unknown tool: ${name}`);
    });
    return server;
  };

  const httpServer = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (opts.bearerToken && req.headers.authorization !== `Bearer ${opts.bearerToken}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (!(req.url ?? '').startsWith('/mcp')) {
      res.writeHead(404).end();
      return;
    }
    let body: unknown;
    try {
      body = req.method === 'POST' ? await readBody(req) : undefined;
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }));
      return;
    }
    // Stateless: a fresh Server + transport per request (no session id), as the SDK
    // documents, so request ids from concurrent clients never collide.
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });

  const host = opts.host ?? '127.0.0.1';
  await new Promise<void>((resolve) => httpServer.listen(opts.port ?? 0, host, resolve));
  const { port } = httpServer.address() as AddressInfo;
  return {
    url: `http://${host}:${port}/mcp`,
    port,
    capture,
    calls,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.closeAllConnections?.();
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

// Standalone: `pnpm nx run signals:mcp-fixture-server` (port 8931, bearer from
// MCP_FIXTURE_BEARER when set).
if (require.main === module) {
  const port = Number(process.env.MCP_FIXTURE_PORT ?? 8931);
  const bearerToken = process.env.MCP_FIXTURE_BEARER || undefined;
  void startMcpFixtureServer({ port, bearerToken }).then((fixture) => {
    const readOnly = fixture.capture.toolsList.tools.filter((t) => t.annotations?.readOnlyHint === true).length;
    // eslint-disable-next-line no-console
    console.log(
      `MCP fixture server (replaying ${fixture.capture.initialize.serverInfo?.name ?? 'capture'} from ${fixture.capture.capturedAt}) listening at ${fixture.url}` +
        ` — ${fixture.capture.toolsList.tools.length} tools, ${readOnly} read-only; bearer ${bearerToken ? 'required' : 'not required'}`,
    );
  });
}
