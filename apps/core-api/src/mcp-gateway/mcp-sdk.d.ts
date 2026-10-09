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
  /**
   * 20260921-160000 (MCP Apps): the two resource schemas. Registering a handler
   * for either REQUIRES `capabilities.resources` to have been declared when the
   * Server was constructed — the SDK's `assertRequestHandlerCapability` throws
   * "Server does not support resources" otherwise, and because handlers are
   * registered inside the per-request path, that is a 500 on EVERY request
   * rather than a startup failure a smoke test would catch.
   */
  export const ListResourcesRequestSchema: unknown;
  export const ReadResourceRequestSchema: unknown;
  /**
   * specs/20261002-second-brain-vault: the two prompt schemas. The same rule
   * as the resource schemas above: registering a handler for either REQUIRES
   * `capabilities.prompts` to have been declared when the Server was
   * constructed, or the SDK throws "Server does not support prompts" inside
   * the per-request path.
   */
  export const ListPromptsRequestSchema: unknown;
  export const GetPromptRequestSchema: unknown;
  /**
   * specs/20261008-150000-edge-components: a JSON-RPC error with its own code, so
   * `resources/read` of an unknown URI answers with MCP's resource-not-found (-32002)
   * instead of the internal error a plain thrown `Error` becomes.
   */
  export class McpError extends Error {
    readonly code: number;
    readonly data?: unknown;
    constructor(code: number, message: string, data?: unknown);
  }
  /**
   * The tools/call return shape. The SDK exports this as
   * `Infer<typeof CallToolResultSchema>`, but an ambient `declare module` shadows
   * the package's real typings entirely, so anything imported from this subpath
   * must be declared here too. Open-indexed to mirror the SDK's own passthrough
   * shape — callers reach it via `as unknown as CallToolResult`.
   */
  export interface CallToolResult {
    content: Array<{ [key: string]: unknown }>;
    isError?: boolean;
    [key: string]: unknown;
  }
}

// ---------------------------------------------------------------------------
// Feature 042 — the SDK's OAuth 2.1 AUTHORIZATION SERVER.
//
// Landfall adopts the protocol machinery (metadata, PKCE validation, RFC 7591
// registration, the token grants, RFC 7009 revocation, and the per-endpoint
// rate limiting) rather than writing it — Principle I, research D2. What
// Landfall implements is exactly two adapter interfaces and one screen:
//   • `OAuthRegisteredClientsStore` — who may register (over Prisma);
//   • `OAuthServerProvider`         — what a credential means, and who the user
//                                     is (delegated to the existing sign-in).
//
// These declarations describe only the surface core-api imports. They are
// necessary because the repo compiles with `moduleResolution: "node"` (classic),
// which does not read a package's `exports` map, so TypeScript cannot resolve
// the SDK's subpath types on its own; at RUNTIME Node resolves them through the
// SDK's own `exports` map. Express types are modelled structurally rather than
// imported, so the module needs no `@types/express` at the workspace root.
// ---------------------------------------------------------------------------

declare module '@modelcontextprotocol/sdk/shared/auth.js' {
  /** RFC 7591 client information, as the SDK stores and passes it. */
  export interface OAuthClientInformationFull {
    client_id: string;
    client_id_issued_at?: number;
    client_secret?: string;
    client_secret_expires_at?: number;
    client_name?: string;
    redirect_uris: string[];
    grant_types?: string[];
    response_types?: string[];
    token_endpoint_auth_method?: string;
    scope?: string;
    [k: string]: unknown;
  }
  export interface OAuthTokens {
    access_token: string;
    token_type: string;
    expires_in?: number;
    refresh_token?: string;
    scope?: string;
    [k: string]: unknown;
  }
  export interface OAuthTokenRevocationRequest {
    token: string;
    token_type_hint?: string;
  }
  export interface OAuthMetadata {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    registration_endpoint?: string;
    revocation_endpoint?: string;
    response_types_supported: string[];
    grant_types_supported?: string[];
    code_challenge_methods_supported?: string[];
    token_endpoint_auth_methods_supported?: string[];
    scopes_supported?: string[];
    [k: string]: unknown;
  }
  export interface OAuthProtectedResourceMetadata {
    resource: string;
    authorization_servers: string[];
    scopes_supported?: string[];
    resource_name?: string;
    [k: string]: unknown;
  }
}

declare module '@modelcontextprotocol/sdk/server/auth/types.js' {
  export interface AuthInfo {
    token: string;
    clientId: string;
    scopes: string[];
    expiresAt?: number;
    resource?: URL;
    extra?: Record<string, unknown>;
  }
}

declare module '@modelcontextprotocol/sdk/server/auth/clients.js' {
  import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';
  export interface OAuthRegisteredClientsStore {
    getClient(
      clientId: string,
    ): OAuthClientInformationFull | undefined | Promise<OAuthClientInformationFull | undefined>;
    registerClient?(
      client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'>,
    ): OAuthClientInformationFull | Promise<OAuthClientInformationFull>;
  }
}

declare module '@modelcontextprotocol/sdk/server/auth/provider.js' {
  import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
  import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
  import type {
    OAuthClientInformationFull,
    OAuthTokenRevocationRequest,
    OAuthTokens,
  } from '@modelcontextprotocol/sdk/shared/auth.js';

  /**
   * The minimum of Express's `Response` the provider touches. Modelled
   * structurally so this module needs no `@types/express`.
   */
  export interface OAuthResponse {
    redirect(status: number, url: string): void;
    status(code: number): OAuthResponse;
    json(body: unknown): void;
    setHeader(name: string, value: string): void;
  }

  export interface AuthorizationParams {
    state?: string;
    scopes?: string[];
    codeChallenge: string;
    redirectUri: string;
    resource?: URL;
  }

  export interface OAuthServerProvider {
    get clientsStore(): OAuthRegisteredClientsStore;
    authorize(
      client: OAuthClientInformationFull,
      params: AuthorizationParams,
      res: OAuthResponse,
    ): Promise<void>;
    challengeForAuthorizationCode(
      client: OAuthClientInformationFull,
      authorizationCode: string,
    ): Promise<string>;
    exchangeAuthorizationCode(
      client: OAuthClientInformationFull,
      authorizationCode: string,
      codeVerifier?: string,
      redirectUri?: string,
      resource?: URL,
    ): Promise<OAuthTokens>;
    exchangeRefreshToken(
      client: OAuthClientInformationFull,
      refreshToken: string,
      scopes?: string[],
      resource?: URL,
    ): Promise<OAuthTokens>;
    verifyAccessToken(token: string): Promise<AuthInfo>;
    revokeToken?(
      client: OAuthClientInformationFull,
      request: OAuthTokenRevocationRequest,
    ): Promise<void>;
    skipLocalPkceValidation?: boolean;
  }
}

declare module '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js' {
  import type { OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
  import type { McpRequestHandler } from '@modelcontextprotocol/sdk/server/auth/router.js';
  export function authorizationHandler(options: {
    provider: OAuthServerProvider;
    rateLimit?: Record<string, unknown> | false;
  }): McpRequestHandler;
}

declare module '@modelcontextprotocol/sdk/server/auth/handlers/token.js' {
  import type { OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
  import type { McpRequestHandler } from '@modelcontextprotocol/sdk/server/auth/router.js';
  export function tokenHandler(options: {
    provider: OAuthServerProvider;
    rateLimit?: Record<string, unknown> | false;
  }): McpRequestHandler;
}

declare module '@modelcontextprotocol/sdk/server/auth/handlers/register.js' {
  import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
  import type { McpRequestHandler } from '@modelcontextprotocol/sdk/server/auth/router.js';
  export function clientRegistrationHandler(options: {
    clientsStore: OAuthRegisteredClientsStore;
    clientSecretExpirySeconds?: number;
    rateLimit?: Record<string, unknown> | false;
    clientIdGeneration?: boolean;
  }): McpRequestHandler;
}

declare module '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js' {
  import type { OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
  import type { McpRequestHandler } from '@modelcontextprotocol/sdk/server/auth/router.js';
  export function revocationHandler(options: {
    provider: OAuthServerProvider;
    rateLimit?: Record<string, unknown> | false;
  }): McpRequestHandler;
}

declare module '@modelcontextprotocol/sdk/server/auth/handlers/metadata.js' {
  import type { McpRequestHandler } from '@modelcontextprotocol/sdk/server/auth/router.js';
  export function metadataHandler(metadata: unknown): McpRequestHandler;
}

declare module '@modelcontextprotocol/sdk/server/auth/router.js' {
  /** An Express-style middleware, structurally typed. */
  export type McpRequestHandler = (
    req: unknown,
    res: unknown,
    next: (err?: unknown) => void,
  ) => void;
}

declare module '@modelcontextprotocol/sdk/server/auth/errors.js' {
  export class OAuthError extends Error {
    errorCode: string;
    toResponseObject(): { error: string; error_description?: string };
  }
  export class InvalidRequestError extends OAuthError {}
  export class InvalidClientError extends OAuthError {}
  export class InvalidGrantError extends OAuthError {}
  export class InvalidTokenError extends OAuthError {}
  export class InvalidScopeError extends OAuthError {}
  export class AccessDeniedError extends OAuthError {}
  export class ServerError extends OAuthError {}
  export class InvalidClientMetadataError extends OAuthError {}
}
