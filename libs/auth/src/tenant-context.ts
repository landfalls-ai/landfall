import { Injectable, Scope } from '@nestjs/common';

/**
 * Request-scoped holder for the resolved caller and tenant of the current
 * request (T017, FR-021).
 *
 * Populated across the request lifecycle: {@link TenantContextMiddleware}
 * resolves the organization {@link slug} → {@link tenantId}, and
 * {@link JwtAuthGuard} fills in the authenticated {@link userId} and
 * {@link roles} from the verified Keycloak token. A fresh instance exists per
 * request because the provider is `Scope.REQUEST`.
 */
@Injectable({ scope: Scope.REQUEST })
export class TenantContext {
  /** Resolved organization id (UUID) for the request, once known. */
  tenantId?: string;

  /** Organization slug taken from the URL / `x-org-slug` header. */
  slug?: string;

  /** Authenticated Keycloak subject (user id), once verified. */
  userId?: string;

  /** Realm + client roles granted to the caller. */
  roles: string[] = [];

  /** Sets the resolved tenant (organization) id. */
  setTenantId(tenantId: string | undefined): void {
    this.tenantId = tenantId;
  }

  /** Sets the organization slug for the request. */
  setSlug(slug: string | undefined): void {
    this.slug = slug;
  }

  /** Sets the authenticated user id. */
  setUserId(userId: string | undefined): void {
    this.userId = userId;
  }

  /** Replaces the caller's roles. */
  setRoles(roles: string[]): void {
    this.roles = roles;
  }

  /** True when the caller holds the given role. */
  hasRole(role: string): boolean {
    return this.roles.includes(role);
  }
}
