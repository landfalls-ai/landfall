// @landfall/mcp-gateway — the pure, framework-free core of the remote MCP
// gateway for mobile clients (feature 030): the READ-ONLY tool catalog, the
// tool→read-surface dispatcher, secret/raw-id redaction, and the OAuth / DCR
// discovery builders + safe-registration policy. No NestJS, no DB, no
// transport — every safety invariant (read-only catalog, no-write-reachable,
// tenant-scope default-deny, redaction, safe DCR) is a pure function and is
// exhaustively unit-testable. The core-api McpGatewayModule wires the adopted
// MCP SDK transport + an IncidentReader over the existing read surfaces onto it.

export * from './types';
export { READ_ONLY_TOOLS, isReadOnlyTool } from './tools';
export { dispatchTool } from './mapping';
export { redact } from './redact';
export {
  buildProtectedResourceMetadata,
  buildAuthorizationServerMetadata,
  enforceSafeRegistration,
  SAFE_DCR_POLICY,
  type ProtectedResourceMetadata,
  type AuthorizationServerMetadata,
  type ClientRegistrationRequest,
  type SafeClientRegistration,
  type EnforceResult,
} from './oauth';
