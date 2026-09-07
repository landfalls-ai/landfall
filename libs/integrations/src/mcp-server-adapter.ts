// mcp-server-adapter.ts — the generic MCP server integration (specs/20260906-202137-
// pluggable-core, US4, research R16). Any MCP server reachable over Streamable HTTP
// becomes a read-only telemetry source: the wizard collects its endpoint URL, an
// optional bearer token (secret) and a label; `verify()` performs the protocol's
// `initialize` handshake and a `tools/list` and reports how many of the offered tools
// are annotated read-only, because those are the only ones the investigator will ever
// be offered (`McpSourcePlugin` in @landfall/signals).
//
// Written against the wire protocol (JSON-RPC 2.0 over Streamable HTTP, spec revision
// 2025-03-26) through the injected `fetchImpl`, the same way every other adapter in this
// lib verifies — the lib's tests inject a fake fetch and never open a socket, and this
// lib deliberately depends on no MCP SDK: the SDK client lives with the plugin that
// actually calls tools. The two agree on the protocol by construction (both are the
// spec); a server that answers this handshake answers the SDK's.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

interface McpToolLike {
  name?: string;
  annotations?: { readOnlyHint?: boolean };
}

/** Parse a Streamable HTTP response body — plain JSON or an SSE stream — into the
 * JSON-RPC response carrying `id`. */
async function readRpcResponse(res: Response, id: number): Promise<JsonRpcResponse> {
  const text = await res.text();
  const contentType = res.headers.get('content-type') ?? '';
  const candidates: unknown[] = [];
  if (contentType.includes('text/event-stream')) {
    for (const block of text.split(/\n\n+/)) {
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n');
      if (!data) continue;
      try {
        candidates.push(JSON.parse(data));
      } catch {
        // A non-JSON event (keepalive) is not a response.
      }
    }
  } else if (text.trim()) {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) candidates.push(...parsed);
    else candidates.push(parsed);
  }
  const match = candidates.find((c): c is JsonRpcResponse => typeof c === 'object' && c !== null && (c as JsonRpcResponse).id === id);
  if (!match) throw new Error(`no JSON-RPC response with id ${id} in the server's reply`);
  return match;
}

export class McpServerIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'mcp-server';
  readonly name = 'MCP server';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/mcp-server';
  readonly configSchema = {
    fields: [
      {
        key: 'url',
        label: 'Server URL',
        type: 'url' as const,
        required: true,
        help: 'The MCP server’s Streamable HTTP endpoint, e.g. https://mcp.example.com/mcp',
      },
      {
        key: 'bearerToken',
        label: 'Bearer token',
        type: 'secret' as const,
        help: 'Sent as Authorization: Bearer on every request. Leave empty for a server that needs none.',
      },
      {
        key: 'label',
        label: 'Label',
        type: 'text' as const,
        help: 'How this server appears in the investigator’s catalog (e.g. "Grafana MCP")',
      },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const url = String(config.url ?? '').trim();
    const bearerToken = String(config.bearerToken ?? '').trim();
    if (!url) return { ok: false, status: 'failed', detail: 'url required' };
    if (!/^https?:\/\//i.test(url)) return { ok: false, status: 'failed', detail: 'url must start with http:// or https://' };
    const f = ctx.fetchImpl ?? globalThis.fetch;

    const baseHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (bearerToken) baseHeaders.Authorization = `Bearer ${bearerToken}`;
    let sessionId: string | undefined;
    const headers = (): Record<string, string> => ({ ...baseHeaders, ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}) });

    try {
      // 1. initialize — the handshake every MCP client performs first.
      const initRes = await f(url, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: 'landfall-integrations', version: '1.0.0' },
          },
        }),
      });
      if (initRes.status === 401 || initRes.status === 403) {
        return { ok: false, status: 'failed', detail: `MCP server rejected the bearer token (HTTP ${initRes.status})` };
      }
      if (!initRes.ok) return { ok: false, status: 'failed', detail: `MCP server HTTP ${initRes.status} on initialize` };
      sessionId = initRes.headers.get('mcp-session-id') ?? undefined;
      const init = await readRpcResponse(initRes, 1);
      if (init.error) return { ok: false, status: 'failed', detail: `MCP initialize error: ${init.error.message ?? 'unknown'}` };
      const serverInfo = (init.result as { serverInfo?: { name?: string; version?: string } } | undefined)?.serverInfo;

      // 2. notifications/initialized — the client's acknowledgement (no response body).
      await f(url, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      });

      // 3. tools/list — what the investigator would be offered.
      const listRes = await f(url, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      });
      if (!listRes.ok) return { ok: false, status: 'failed', detail: `MCP server HTTP ${listRes.status} on tools/list` };
      const list = await readRpcResponse(listRes, 2);
      if (list.error) return { ok: false, status: 'failed', detail: `MCP tools/list error: ${list.error.message ?? 'unknown'}` };
      const tools = ((list.result as { tools?: McpToolLike[] } | undefined)?.tools ?? []).filter(
        (t): t is McpToolLike => typeof t === 'object' && t !== null,
      );
      const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true).length;

      // 4. Tidy up the session, best-effort (a stateless server has none).
      if (sessionId) {
        try {
          await f(url, { method: 'DELETE', headers: headers() });
        } catch {
          // Not part of the health verdict.
        }
      }

      const name = serverInfo?.name ? `${serverInfo.name}${serverInfo.version ? ` ${serverInfo.version}` : ''}` : 'MCP server';
      const detail =
        readOnly > 0
          ? `${name} reachable: ${readOnly} read-only tool${readOnly === 1 ? '' : 's'} of ${tools.length} offered will be available to the investigator`
          : `${name} reachable, but none of its ${tools.length} tool${tools.length === 1 ? '' : 's'} is annotated read-only, so nothing will be offered to the investigator`;
      return { ok: true, status: 'connected', detail };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
