import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import type { SetSsoConfig, SsoConfigView } from '@landfall/contracts';
import { KeycloakAdminService } from './keycloak-admin.service';

/** Shape persisted in `Organization.ssoConfig` (includes the secret). */
interface StoredSsoConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

/**
 * Per-org enterprise OIDC SSO configuration (US4/T048).
 *
 * Persists the org's IdP settings (issuer + client id + client secret) to
 * `Organization.ssoConfig`, flips `ssoEnabled`, and brokers the provider into
 * Keycloak best-effort. The client secret is stored but never returned by
 * {@link getConfig}.
 */
@Injectable()
export class SsoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly keycloak: KeycloakAdminService,
  ) {}

  /**
   * Sets (or replaces) the SSO configuration for the org identified by `slug`.
   * Stores `{ issuer, clientId, clientSecret }`, enables SSO, brokers the IdP
   * into Keycloak (best-effort), and records a `sso.configured` audit entry.
   */
  async setConfig(
    actorUserId: string,
    slug: string,
    dto: SetSsoConfig,
  ): Promise<SsoConfigView> {
    const org = await this.resolveOrg(slug);

    const stored: Prisma.InputJsonObject = {
      issuer: dto.issuer,
      clientId: dto.clientId,
      clientSecret: dto.clientSecret,
    };

    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({
        where: { id: org.id },
        data: { ssoEnabled: true, ssoConfig: stored },
      }),
    );

    // Best-effort IdP brokering — never fails the request (Keycloak may be
    // unconfigured locally).
    await this.keycloak.upsertOrgIdentityProvider(
      { id: org.id, slug: org.slug },
      {
        issuer: dto.issuer,
        clientId: dto.clientId,
        clientSecret: dto.clientSecret,
      },
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'sso.configured',
      targetType: 'organization',
      targetId: org.id,
      outcome: 'allowed',
    });

    return { ssoEnabled: true, issuer: dto.issuer, clientId: dto.clientId };
  }

  /**
   * Returns the org's SSO configuration with the client secret redacted. 404 if
   * no org matches `slug`.
   *
   * Issue #986: this used to be a bare `organization.findUnique({ where:
   * { slug } })` — pre-tenant, so under the least-privilege `landfall_app`
   * role (`FORCE ROW LEVEL SECURITY`, no tenant context set yet) it matched
   * ZERO rows regardless of whether the org existed, surfacing a raw
   * "Organization not found: <slug>" on the Security & SSO tab for every org.
   * `resolveTenantIdBySlug` + `withTenant` is the established pre-tenant →
   * tenant-scoped-read pattern (`OrganizationsService`, `AdmissionPolicyController`).
   */
  async getConfig(slug: string): Promise<SsoConfigView> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { ssoEnabled: true, ssoConfig: true },
      }),
    );
    if (!org) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }

    const config = this.parseStored(org.ssoConfig);
    return {
      ssoEnabled: org.ssoEnabled,
      issuer: config?.issuer,
      clientId: config?.clientId,
    };
  }

  /** Resolves the org id + slug for a workspace slug (404 if unknown). Same
   * pre-tenant fix as {@link getConfig} above. */
  private async resolveOrg(
    slug: string,
  ): Promise<{ id: string; slug: string }> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { id: true, slug: true },
      }),
    );
    if (!org) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return org;
  }

  /** Narrows the persisted JSON into a {@link StoredSsoConfig}, if present. */
  private parseStored(value: unknown): StoredSsoConfig | undefined {
    if (value === null || typeof value !== 'object') {
      return undefined;
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record['issuer'] === 'string' &&
      typeof record['clientId'] === 'string'
    ) {
      return {
        issuer: record['issuer'],
        clientId: record['clientId'],
        clientSecret:
          typeof record['clientSecret'] === 'string'
            ? record['clientSecret']
            : '',
      };
    }
    return undefined;
  }
}
