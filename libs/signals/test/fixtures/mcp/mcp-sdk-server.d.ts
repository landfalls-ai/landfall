// mcp-sdk-server.d.ts — test-scoped ambient typings for the SERVER subpaths of
// @modelcontextprotocol/sdk that `fixture-server.ts` uses (pluggable-core US4, T085).
// Same workaround as `../../../src/plugins/mcp/mcp-sdk.d.ts` (client side): the repo's
// `moduleResolution: "node"` cannot read the SDK's `exports` map.
//
// Deliberately declares the SAME shapes as `apps/core-api/src/mcp-gateway/mcp-sdk.d.ts`
// for these three module names, and is picked up ONLY by this lib's own spec program
// (`tsconfig.spec.json` includes `test/**`; nothing references it). core-api compiles
// `fixture-server.ts` through its own declarations when an integration spec imports it,
// so the two files never sit in one program — a duplicate `declare module` for the same
// class would be a compile error.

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
  export interface CallToolResult {
    content: Array<{ [key: string]: unknown }>;
    isError?: boolean;
    [key: string]: unknown;
  }
}
