// @landfall/auth — enterprise OIDC auth for the Landfall platform.
//
// Landfall is an OIDC relying party to Keycloak: incoming requests carry
// Keycloak-issued JWTs, verified here against the realm JWKS. This library
// provides the request-scoped tenant/caller context, the authN/authZ guards,
// the route decorators, and the tenant-resolution middleware (T017, T018).

export { TenantContext } from './tenant-context';
export { JwtAuthGuard } from './jwt-auth.guard';
export { RolesGuard } from './roles.guard';
export { PoliciesGuard } from './policies.guard';
export { OpenFgaService, AUTHORIZATION_MODEL } from './openfga.service';
// Pluggable-core T111 — the Authorizer port. The conformance suite is NOT
// re-exported here (it uses Jest globals); import `@landfall/auth/conformance`.
export { AUTHORIZER, AuthorizerUnavailableError, orgObject, incidentObject, userSubject } from './authorizer';
export type { Authorizer, AuthorizerCapabilities, RelationTuple } from './authorizer';
export { InMemoryAuthorizer } from './in-memory-authorizer';
export type { InMemoryAuthorizerOptions } from './in-memory-authorizer';
export { resolveAuthorizer, AUTHORIZER_VALUES } from './resolve-authorizer';
export { TenantContextMiddleware } from './tenant-context.middleware';
export {
  RequireRole,
  RequirePermission,
  CurrentUser,
  CurrentTenant,
  OrgTenantId,
  orgTenantIdOf,
  ROLES_METADATA_KEY,
  PERMISSION_METADATA_KEY,
} from './decorators';
export type {
  PermissionObjectType,
  PermissionRequirement,
  RequirePermissionOptions,
} from './decorators';
export { AuthModule } from './auth.module';
export type { AuthenticatedUser, AuthenticatedRequest } from './types';
export {
  verifyLandfallToken,
  keycloakVerifyInput,
  edgeScopeFromClaims,
  LANDFALL_SESSION_ISSUER,
  EDGE_SESSION_AUDIENCE,
} from './token-verifier';
export type { Principal, PrincipalKind, EdgeScope, VerifyOptions, KeycloakKeyInput, AuthMethod } from './token-verifier';

// Feature 042 — the HOSTED CONNECTOR's own credential family. Deliberately a
// separate verifier: `verifyLandfallToken` is never taught about it, so a
// connector credential is refused by the REST guard, the realtime handshake and
// the edge-join path without any of them changing (FR-008, SC-010).
export { verifyMcpAccessToken, MCP_TOKEN_ISSUER, MCP_TOKEN_AUDIENCE } from './mcp-token';
export type { McpPrincipal, McpTokenScope, McpVerifyOptions } from './mcp-token';

// Feature 043 — the ONE place the three authentication branches are chosen
// (FR-056, SC-010). Consumed by core-api (web), libs/edge-bridge (CLI) and
// feature 042 (the hosted connector). A second implementation must not exist.
export { resolveAuthBranch, allowsPassword, tenantOidcBranch } from './branch-resolver';
export type {
  AuthBranch,
  BranchContext,
  BranchOrganization,
  BranchResolution,
} from './branch-resolver';

// Feature 043 slice 6 — Keycloak speaks for LANDFALL PERSONNEL ONLY (FR-050).
// The policy is pure and lives here; the database lookup that feeds it belongs
// to the caller (core-api's KeycloakPersonnelGate).
export {
  decideKeycloakOrgAcceptance,
  refuseAllKeycloakOrganizations,
  KeycloakOrganizationRefused,
} from './keycloak-org-gate';
export type {
  KeycloakAcceptanceReason,
  KeycloakGateOptions,
  KeycloakOrgAcceptance,
  KeycloakOrgAuthorizer,
  KeycloakOrgFacts,
  KeycloakRefusalReason,
} from './keycloak-org-gate';

// Feature 043 — the organization pin, asserted in the APPLICATION layer.
export { assertOrgPin, OrgPinViolation } from './org-pin';
export type { OrgPinInput } from './org-pin';
