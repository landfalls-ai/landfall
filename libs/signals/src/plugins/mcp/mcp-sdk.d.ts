// mcp-sdk.d.ts — minimal ambient typings for the CLIENT subpaths of the adopted MCP
// TypeScript SDK (@modelcontextprotocol/sdk@1.29.0) that the generic MCP source uses
// (specs/20260906-202137-pluggable-core, research R16 / review F13).
//
// The repo compiles with `moduleResolution: "node"` (classic, tsconfig.base.json:5),
// which does not read a package's `exports` map, so TS cannot resolve the SDK's
// subpath *types* on its own — at RUNTIME Node resolves them through the SDK's
// `exports` (`./*` wildcard → `dist/cjs/*`). This is the same workaround
// `apps/core-api/src/mcp-gateway/mcp-sdk.d.ts` uses for the SERVER subpaths; the two
// files deliberately declare disjoint module names so both can sit in one program
// (core-api compiles this lib's sources through the `@landfall/signals` path alias).
// `mcp-source-plugin.ts` pulls this file in with a triple-slash reference so every
// program that imports the plugin sees these declarations.
//
// Only the surface the plugin and the fixture capture use is declared; the real
// implementations are the SDK's.

declare module '@modelcontextprotocol/sdk/client/index.js' {
  export interface Implementation {
    name: string;
    version: string;
    title?: string;
  }
  export interface ClientOptions {
    capabilities?: Record<string, unknown>;
  }
  /** MCP tool annotations (2025-03-26 spec): behavioural hints the server declares. */
  export interface ToolAnnotations {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
    [key: string]: unknown;
  }
  export interface ToolInputSchema {
    type: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  }
  export interface Tool {
    name: string;
    title?: string;
    description?: string;
    inputSchema: ToolInputSchema;
    outputSchema?: Record<string, unknown>;
    annotations?: ToolAnnotations;
    [key: string]: unknown;
  }
  export interface ListToolsResult {
    tools: Tool[];
    nextCursor?: string;
    [key: string]: unknown;
  }
  export interface CallToolResult {
    content: Array<{ type: string; text?: string; [key: string]: unknown }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
    [key: string]: unknown;
  }
  export interface RequestOptions {
    timeout?: number;
    signal?: AbortSignal;
  }
  export class Client {
    constructor(clientInfo: Implementation, options?: ClientOptions);
    connect(transport: unknown, options?: RequestOptions): Promise<void>;
    close(): Promise<void>;
    getServerCapabilities(): Record<string, unknown> | undefined;
    getServerVersion(): Implementation | undefined;
    getInstructions(): string | undefined;
    listTools(params?: { cursor?: string }, options?: RequestOptions): Promise<ListToolsResult>;
    callTool(
      params: { name: string; arguments?: Record<string, unknown> },
      resultSchema?: unknown,
      options?: RequestOptions,
    ): Promise<CallToolResult>;
  }
}

declare module '@modelcontextprotocol/sdk/client/streamableHttp.js' {
  export interface StreamableHTTPClientTransportOptions {
    /** Merged into every HTTP request — the bearer token rides in `headers`. */
    requestInit?: RequestInit;
    /** Injected fetch (tests); defaults to the global. */
    fetch?: typeof fetch;
    sessionId?: string;
    /** OAuth client provider (the SDK's `OAuthClientProvider`); only the
     *  MCP-gateway integration spec drives this path, typed loosely here
     *  because this ambient declaration is shared by every program that
     *  includes the signals lib. */
    authProvider?: unknown;
  }
  export class StreamableHTTPClientTransport {
    constructor(url: URL, opts?: StreamableHTTPClientTransportOptions);
    get sessionId(): string | undefined;
    start(): Promise<void>;
    close(): Promise<void>;
    /** Completes the OAuth code exchange started by a failed `connect()`. */
    finishAuth(authorizationCode: string): Promise<void>;
  }
}
