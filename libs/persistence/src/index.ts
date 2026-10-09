// @landfall/persistence — Prisma-backed persistence layer for the Landfall platform.
// Provides the Nest PrismaService, the global PersistenceModule, the RLS
// tenant helper (withTenant), the default-role seeder, and re-exports the
// generated Prisma client types/enums for convenience.

export { PrismaService } from './prisma.service';
export { PersistenceModule } from './persistence.module';
export {
  withTenant,
  assertTenantId,
  type DbClient,
} from './tenant/with-tenant';
export { resolveTenantIdBySlug } from './tenant/resolve-tenant';
export { isUndefinedFunction } from './postgres-errors';
export { resolveInvitationByTokenHash } from './tenant/resolve-invitation';
export {
  resolveOrgByIngestTokenHash,
  resolveOrgByOpsgenieSecretHash,
  resolveOrgByAlertmanagerSecretHash,
  resolveOrgByBuzzSecretHash,
  type ResolvedIngestOrg,
} from './tenant/resolve-ingest-secret';
// specs/20261003-020000-k8s-cluster-agent: the cluster agent token resolver (migration 0071).
export { resolveAgentTokenByHash, type ResolvedAgentToken } from './tenant/resolve-agent-token';
export {
  resolveMcpGrantByHash,
  resolveMcpGrantTenant,
  type ResolvedMcpGrant,
} from './tenant/resolve-mcp-grant';
export {
  resolveGithubInstallation,
  type ResolvedGithubInstallation,
} from './tenant/resolve-github-installation';
export { orgByTenantId } from './tenant/org-by-tenant-id';
export { listUserTenantIds } from './tenant/list-user-tenants';
export {
  seedDefaultRoles,
  DEFAULT_SYSTEM_ROLE_KEYS,
  type DefaultSystemRoleKey,
} from './seed/default-roles';

// Re-export the generated Prisma namespace, client, model types and enums.
export * from '@prisma/client';
