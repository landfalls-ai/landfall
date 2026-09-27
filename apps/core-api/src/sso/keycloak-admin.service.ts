import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { tracedFetch } from '@landfall/observability';
import { errorMessage } from '../common/error-message';

/** The OIDC settings brokered into Keycloak for an organization. */
export interface OrgOidcConfig {
  /** External IdP issuer URL (its OIDC discovery base). */
  issuer: string;
  /** OIDC client id registered with the external IdP. */
  clientId: string;
  /** OIDC client secret registered with the external IdP. */
  clientSecret: string;
}

/** Minimal org shape this service needs to derive a stable IdP alias. */
export interface KeycloakOrg {
  id: string;
  slug: string;
}

/** Keycloak identity-provider representation (subset we set). */
interface IdentityProviderRepresentation {
  alias: string;
  displayName: string;
  providerId: 'oidc';
  enabled: boolean;
  config: Record<string, string>;
}

/**
 * Thin Keycloak Admin REST client for per-org enterprise SSO brokering
 * (US4/T048).
 *
 * Authenticates to the realm token endpoint with the service account's
 * client-credentials grant, then creates/updates an OIDC identity provider per
 * organization. Every call is **best-effort**: Keycloak is frequently
 * unconfigured in local/dev environments, so any network/HTTP error is logged
 * as a warning and swallowed rather than failing the originating request.
 *
 * TODO(US4): full per-org identity brokering uses Keycloak 26 Organizations
 * (organization-scoped IdPs + domain-based home-realm discovery). That is
 * finalized once a real external IdP is available to test against; until then
 * we register a realm-level OIDC IdP aliased per organization.
 */
@Injectable()
export class KeycloakAdminService {
  private readonly logger = new Logger(KeycloakAdminService.name);

  constructor(private readonly config: AppConfigService) {}

  /**
   * Creates or updates the OIDC identity provider for `org`. Best-effort: on any
   * failure (including an unreachable Keycloak) it logs a warning and returns
   * without throwing, so SSO configuration still succeeds and persists locally.
   */
  async upsertOrgIdentityProvider(
    org: KeycloakOrg,
    oidcConfig: OrgOidcConfig,
  ): Promise<void> {
    try {
      const token = await this.fetchAdminToken();
      if (!token) {
        return;
      }

      const { url, realm } = this.config.keycloak;
      const alias = this.aliasFor(org);
      const representation = this.buildRepresentation(alias, org, oidcConfig);
      const base = `${url}/admin/realms/${realm}/identity-provider/instances`;

      // PUT updates an existing instance; a 404 means it does not exist yet, so
      // fall back to POST to create it.
      const updateRes = await tracedFetch(`${base}/${encodeURIComponent(alias)}`, {
        method: 'PUT',
        headers: this.jsonAuthHeaders(token),
        body: JSON.stringify(representation),
      });

      if (updateRes.status === 404) {
        const createRes = await tracedFetch(base, {
          method: 'POST',
          headers: this.jsonAuthHeaders(token),
          body: JSON.stringify(representation),
        });
        if (!createRes.ok) {
          this.logger.warn(
            `Keycloak IdP create for org ${org.id} returned ${createRes.status}`,
          );
        }
        return;
      }

      if (!updateRes.ok) {
        this.logger.warn(
          `Keycloak IdP update for org ${org.id} returned ${updateRes.status}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Keycloak admin unreachable; skipping IdP brokering for org ${org.id}: ${
          errorMessage(error)
        }`,
      );
    }
  }

  /**
   * Obtains a realm admin access token via the client-credentials grant, or
   * `undefined` when Keycloak is unreachable / rejects the request.
   */
  private async fetchAdminToken(): Promise<string | undefined> {
    const { url, realm, clientId, clientSecret } = this.config.keycloak;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });

    const res = await tracedFetch(
      `${url}/realms/${realm}/protocol/openid-connect/token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      },
    );
    if (!res.ok) {
      this.logger.warn(
        `Keycloak token endpoint returned ${res.status}; skipping IdP brokering`,
      );
      return undefined;
    }

    const json = (await res.json()) as { access_token?: string };
    return json.access_token;
  }

  /** A stable, realm-unique alias for the org's brokered IdP. */
  private aliasFor(org: KeycloakOrg): string {
    return `org-${org.slug}`;
  }

  private buildRepresentation(
    alias: string,
    org: KeycloakOrg,
    oidc: OrgOidcConfig,
  ): IdentityProviderRepresentation {
    const issuer = oidc.issuer.replace(/\/$/, '');
    return {
      alias,
      displayName: `SSO for ${org.slug}`,
      providerId: 'oidc',
      enabled: true,
      config: {
        clientId: oidc.clientId,
        clientSecret: oidc.clientSecret,
        issuer,
        // Standard OIDC endpoints derived from the issuer. A production
        // integration would instead import these from the IdP's discovery
        // document (`${issuer}/.well-known/openid-configuration`).
        authorizationUrl: `${issuer}/protocol/openid-connect/auth`,
        tokenUrl: `${issuer}/protocol/openid-connect/token`,
        clientAuthMethod: 'client_secret_post',
        syncMode: 'IMPORT',
        defaultScope: 'openid email profile',
      },
    };
  }

  private jsonAuthHeaders(token: string): Record<string, string> {
    return {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    };
  }
}
