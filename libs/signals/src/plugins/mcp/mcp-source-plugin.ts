// mcp-source-plugin.ts — the generic MCP source (specs/20260906-202137-pluggable-core, US4,
// research R16, contracts/phase-2-ports.md "McpSourcePlugin").
//
// Any MCP server reachable over Streamable HTTP becomes a telemetry source in the
// investigator's catalog, with zero agent-side special-casing (constitution integration
// DoD item 2): `operations()` is the server's `tools/list`, filtered to the tools whose
// `annotations.readOnlyHint === true`; `invoke()` is `tools/call` with the result passed
// through verbatim as `RawResult.raw`. Unannotated tools are treated as NOT read-only —
// the MCP specification's own pessimistic default — and excluded with one log line per
// tool, so a server that never annotated anything contributes nothing rather than a
// write surface. Landfall never calls a tool it did not list as read-only.
//
// The SDK's `Client` + `StreamableHTTPClientTransport` are used as-is (buy over build);
// the bearer token rides in the transport's `requestInit.headers`. The subpath typings
// come from `mcp-sdk.d.ts` beside this file (see its header for why).
//
// `operations()` is synchronous on the `SourcePlugin` contract, so discovery is a
// separate async step: `refresh()` performs `tools/list` and caches the result; the
// factory awaits it inside `buildFrom` (which the tenant resolver caches for 60s), and
// `createPluginRegistry` callers may call it themselves. Before `refresh()` the plugin
// advertises nothing.

// The ambient SDK subpath declarations must be part of every program that
// compiles this file (moduleResolution: node cannot read the SDK's exports
// map); a reference directive is the one mechanism that travels with the file.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./mcp-sdk.d.ts" />
import { Logger } from '@nestjs/common';
import {
  Client,
  type CallToolResult,
  type Tool,
  type ToolInputSchema,
} from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { rawResult, type SourcePlugin } from '../plugin';

/** The catalog id every MCP connection shares; connections are told apart by
 * `ConnectedPlugin.connectionId` / `label`, exactly like a second AWS account. */
export const MCP_SOURCE = 'mcp-server';

export interface McpPluginConfig {
  /** The server's Streamable HTTP endpoint, e.g. `https://mcp.example.com/mcp`. */
  url: string;
  /** Sent as `Authorization: Bearer …` on every request; absent for an open server. */
  bearerToken?: string;
  /** Operator label, surfaced in the catalog entry. */
  label?: string;
  /** Injected fetch (tests); defaults to the global. */
  fetchImpl?: typeof fetch;
  /** Per-request timeout for `tools/list` and `tools/call`. */
  requestTimeoutMs?: number;
}

/** The identity this plugin presents to the server. */
export const MCP_CLIENT_INFO = { name: 'landfall-signals', version: '1.0.0' } as const;

const DEFAULT_TIMEOUT_MS = 30_000;

/** One-line description of a tool for the catalog: title, then description, then name. */
function describe(tool: Tool): string {
  const text = (tool.description ?? '').trim();
  const title = tool.annotations?.title ?? tool.title;
  if (text) return title && !text.startsWith(title) ? `${title}: ${text}` : text;
  return title ?? tool.name;
}

/** `inputSchema.properties` → the catalog's advisory `params` hints (name → "type — description"). */
export function paramsFromInputSchema(schema: ToolInputSchema | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const props = schema?.properties ?? {};
  const required = new Set(schema?.required ?? []);
  for (const [name, def] of Object.entries(props)) {
    const d = (def ?? {}) as { type?: unknown; description?: unknown; enum?: unknown[] };
    const type = Array.isArray(d.type) ? d.type.join('|') : typeof d.type === 'string' ? d.type : Array.isArray(d.enum) ? 'enum' : 'any';
    const desc = typeof d.description === 'string' ? d.description.trim() : '';
    const parts = [type + (required.has(name) ? ', required' : '')];
    if (desc) parts.push(desc);
    out[name] = parts.join(' — ');
  }
  return out;
}

export interface McpDiscovery {
  /** The tools the catalog offers. */
  readOnly: Tool[];
  /** Tools listed by the server but not offered, with why. */
  excluded: Array<{ name: string; reason: 'unannotated' | 'not-read-only' }>;
}

/** Decide which listed tools are offered. Pure, so it is testable without a server. */
export function partitionTools(tools: Tool[]): McpDiscovery {
  const readOnly: Tool[] = [];
  const excluded: McpDiscovery['excluded'] = [];
  for (const tool of tools) {
    const hint = tool.annotations?.readOnlyHint;
    if (hint === true) readOnly.push(tool);
    else excluded.push({ name: tool.name, reason: hint === undefined ? 'unannotated' : 'not-read-only' });
  }
  return { readOnly, excluded };
}

export class McpSourcePlugin implements SourcePlugin {
  readonly source = MCP_SOURCE;
  private readonly logger: Logger;
  private tools: Tool[] = [];
  private client: Client | undefined;
  private connecting: Promise<Client> | undefined;

  constructor(
    private readonly config: McpPluginConfig,
    logger?: Logger,
  ) {
    this.logger = logger ?? new Logger(McpSourcePlugin.name);
  }

  /** The connection's operator label, for the catalog entry. */
  get label(): string | undefined {
    return this.config.label;
  }

  /** The read-only tools discovered by the last `refresh()`. */
  get readOnlyTools(): readonly Tool[] {
    return this.tools;
  }

  operations(): OperationDescriptor[] {
    return this.tools.map((tool) => ({
      operation: tool.name,
      description: describe(tool),
      params: paramsFromInputSchema(tool.inputSchema),
      // 20260906-204144-data-source-sdk: `kind` is now required on every descriptor.
      // An MCP server's tools are arbitrary and this plugin implements no canonical
      // capability of its own (raw `tools/call` passthrough only), so there is no
      // per-tool signal to derive a kind from; `metrics` is the least-surprising
      // default — the servers this integration exists for (mcp-grafana and similar
      // observability tools) are metrics-shaped, and a wrong kind here only affects
      // which discovery tool groups the operation under, never what it returns.
      kind: 'metrics',
    }));
  }

  /**
   * `tools/list` (following `nextCursor` pages), filtered to read-only tools. Excluded
   * tools are logged once each, at debug: an MCP server offering write tools is normal,
   * and the log line exists so "why is tool X missing from the catalog" is answerable.
   * Throws on a transport/protocol failure — the factory turns that into a refusal.
   */
  async refresh(): Promise<McpDiscovery> {
    const client = await this.connected();
    const listed: Tool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, this.requestOptions());
      listed.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    const discovery = partitionTools(listed);
    for (const { name, reason } of discovery.excluded) {
      this.logger.debug(
        `mcp-server ${this.describeServer()}: tool "${name}" excluded from the catalog (${
          reason === 'unannotated' ? 'no readOnlyHint annotation; MCP treats unannotated tools as not read-only' : 'annotated readOnlyHint=false'
        })`,
      );
    }
    this.tools = discovery.readOnly;
    return discovery;
  }

  /**
   * `tools/call`, raw result passed through. A tool the catalog does not offer is an
   * unknown operation (thrown, so the registry's `partial` envelope carries it, the same
   * as every other plugin); a transport or protocol failure, or a tool result flagged
   * `isError`, is returned as `partial: true` with the message.
   */
  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    if (!this.tools.some((t) => t.name === operation)) {
      throw new Error(`Unknown mcp-server operation: ${operation} (only tools annotated readOnlyHint=true are offered)`);
    }
    let result: CallToolResult;
    try {
      const client = await this.connected();
      result = await client.callTool({ name: operation, arguments: params }, undefined, this.requestOptions());
    } catch (error) {
      // The session may be gone (server restarted, token rotated): drop it so the next
      // call reconnects instead of failing forever on a dead transport.
      await this.disconnect();
      return {
        ...rawResult(this.source, operation, params, undefined),
        partial: true,
        error: `mcp-server ${this.describeServer()}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (result.isError) {
      const text = result.content
        .map((c) => (typeof c.text === 'string' ? c.text : ''))
        .filter(Boolean)
        .join('\n');
      return {
        ...rawResult(this.source, operation, params, result),
        partial: true,
        error: `mcp-server tool "${operation}" reported an error${text ? `: ${text}` : ''}`,
      };
    }
    return rawResult(this.source, operation, params, result);
  }

  /** Close the session, if one is open. Safe to call repeatedly. */
  async close(): Promise<void> {
    await this.disconnect();
  }

  private requestOptions() {
    return { timeout: this.config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS };
  }

  private describeServer(): string {
    return this.config.label ? `"${this.config.label}"` : this.config.url;
  }

  /** Lazily connect once; concurrent callers share the in-flight connection. */
  private connected(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    if (!this.connecting) {
      this.connecting = (async () => {
        const client = new Client({ ...MCP_CLIENT_INFO });
        const headers: Record<string, string> = {};
        if (this.config.bearerToken) headers.Authorization = `Bearer ${this.config.bearerToken}`;
        const transport = new StreamableHTTPClientTransport(new URL(this.config.url), {
          requestInit: { headers },
          ...(this.config.fetchImpl ? { fetch: this.config.fetchImpl } : {}),
        });
        try {
          await client.connect(transport, this.requestOptions());
        } catch (error) {
          this.connecting = undefined;
          throw error;
        }
        this.client = client;
        this.connecting = undefined;
        return client;
      })();
    }
    return this.connecting;
  }

  private async disconnect(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    this.connecting = undefined;
    if (!client) return;
    try {
      await client.close();
    } catch {
      // A close on a dead transport has nothing left to release.
    }
  }
}
