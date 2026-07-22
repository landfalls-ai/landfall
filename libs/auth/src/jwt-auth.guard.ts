import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { TenantContext } from './tenant-context';
import type { AuthenticatedRequest, AuthenticatedUser } from './types';

/** A verifier produced by {@link createRemoteJWKSet}. */
type RemoteJWKSet = ReturnType<typeof createRemoteJWKSet>;

/**
 * Module-level cache of remote JWK sets keyed by JWKS URL. `createRemoteJWKSet`
 * maintains its own in-memory key cache, so we must reuse the same function
 * across requests rather than rebuilding it each time (the guard is
 * request-scoped by virtue of injecting {@link TenantContext}).
 */
const jwksCache = new Map<string, RemoteJWKSet>();

interface KeycloakRealmAccess {
  roles?: string[];
}

interface KeycloakResourceAccess {
  [clientId: string]: { roles?: string[] } | undefined;
}

/**
 * Guard that authenticates the request by verifying its `Authorization: Bearer`
 * token against Keycloak's JWKS using **jose** (T017, FR-021).
 *
 * Landfall acts as an OIDC relying party: tokens are Keycloak-issued JWTs verified
 * against `${keycloak.url}/realms/${realm}/protocol/openid-connect/certs`. On
 * success the guard populates `request.user` and the request-scoped
 * {@link TenantContext} (userId + roles). It is default-deny: any missing or
 * invalid token yields {@link UnauthorizedException}.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly tenantContext: TenantContext,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const { url, realm } = this.config.keycloak;
    const issuer = `${url.replace(/\/$/, '')}/realms/${realm}`;
    const jwks = this.getJwkSet(`${issuer}/protocol/openid-connect/certs`);

    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, jwks, { issuer }));
    } catch (error) {
      this.logger.debug(
        `JWT verification failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new UnauthorizedException('Invalid bearer token');
    }

    if (!payload.sub) {
      throw new UnauthorizedException('Token has no subject');
    }

    const roles = this.extractRoles(payload);
    const user: AuthenticatedUser = {
      sub: payload.sub,
      email: typeof payload['email'] === 'string' ? payload['email'] : undefined,
      roles,
    };

    request.user = user;
    request.tenantContext = this.tenantContext;
    this.tenantContext.setUserId(user.sub);
    this.tenantContext.setRoles(roles);

    return true;
  }

  private extractBearerToken(request: AuthenticatedRequest): string | undefined {
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    if (!value) {
      return undefined;
    }
    const [scheme, token] = value.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return undefined;
    }
    return token.trim();
  }

  private getJwkSet(jwksUri: string): RemoteJWKSet {
    let cached = jwksCache.get(jwksUri);
    if (!cached) {
      cached = createRemoteJWKSet(new URL(jwksUri));
      jwksCache.set(jwksUri, cached);
    }
    return cached;
  }

  /** Flattens Keycloak realm roles and this client's resource roles. */
  private extractRoles(payload: JWTPayload): string[] {
    const roles = new Set<string>();

    const realmAccess = payload['realm_access'] as
      | KeycloakRealmAccess
      | undefined;
    for (const role of realmAccess?.roles ?? []) {
      roles.add(role);
    }

    const resourceAccess = payload['resource_access'] as
      | KeycloakResourceAccess
      | undefined;
    const { clientId } = this.config.keycloak;
    for (const role of resourceAccess?.[clientId]?.roles ?? []) {
      roles.add(role);
    }

    return [...roles];
  }
}
