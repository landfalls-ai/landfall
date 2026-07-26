// mcp-sdk.d.ts — minimal ambient typings for the subpaths of the adopted MCP
// TypeScript SDK (@modelcontextprotocol/sdk) that this module imports. The repo
// compiles with `moduleResolution: "node"` (classic), which does not read a
// package's `exports` map, so TS cannot resolve the SDK's subpath *types* on its
// own — at RUNTIME Node resolves them via the SDK's `exports` (`./*` wildcard →
// `dist/cjs/*`). These declarations describe only the small surface we use
// (a low-level Server + the stateless Streamable HTTP transport + the two
// request schemas); the real implementations are the SDK's.

declare module '@modelcontextprotocol/sdk/server/index.js' {
  export interface Implementation {
    name: string;
    version: string;
  }
  export interface ServerOptions {
    capabilities?: Record<string, unknown>;
    instructions?: string;
  }
  export class Server {
    constructor(serverInfo: Implementation, options?: ServerOptions);
    setRequestHandler(
      requestSchema: unknown,
      handler: (request: McpRequest, extra: unknown) => unknown | Promise<unknown>,
    ): void;
    connect(transport: unknown): Promise<void>;
    close(): Promise<void>;
  }
  /** The narrowed request shape our tools/list + tools/call handlers read. */
  export interface McpRequest {
    method: string;
    params?: { name?: string; arguments?: unknown; [k: string]: unknown };
  }
}

declare module '@modelcontextprotocol/sdk/server/streamableHttp.js' {
  import type { IncomingMessage, ServerResponse } from 'node:http';
  export interface StreamableHTTPServerTransportOptions {
    sessionIdGenerator: (() => string) | undefined;
    enableJsonResponse?: boolean;
  }
  export class StreamableHTTPServerTransport {
    constructor(options?: StreamableHTTPServerTransportOptions);
    handleRequest(req: IncomingMessage, res: ServerResponse, parsedBody?: unknown): Promise<void>;
    close(): Promise<void>;
  }
}

declare module '@modelcontextprotocol/sdk/types.js' {
  export const ListToolsRequestSchema: unknown;
  export const CallToolRequestSchema: unknown;
}
