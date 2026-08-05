import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { TenantContext } from './tenant-context';
import { keycloakVerifyInput, verifyLandfallToken } from './token-verifier';
import { refuseAllKeycloakOrganizations } from './keycloak-org-gate';
import type { AuthenticatedRequest, AuthenticatedUser } from './types';

/**
 * Guard that authenticates the request by verifying its `Authorization: Bearer`
 * token, then populates `request.user` and the request-scoped
 * {@link TenantContext}. Default-deny: any missing or invalid token yields
 * {@link UnauthorizedException}.
 *
 * ── Repointed by feature 043 (task T063, SC-010) ──────────────────────────
 * This guard used to run its own `jose` verification against Keycloak's JWKS —
 * a SECOND, independent verification path alongside `verifyLandfallToken`,
 * which core-api's `SessionAuthGuard`, the realtime gateway and the MCP gateway
 * all share. Two verifiers means two algorithm allow-lists, two issuer
 * policies, and two places a narrowing (such as feature 043's "Keycloak only
 * for internal organizations") has to be remembered. SC-010 asks for exactly
 * one, so this now delegates.
 *
 * The behavioural consequence is intentional and slightly wider than before:
 * a native Landfall session is now accepted here too, where previously only a
 * Keycloak token was. That matches every other surface in the platform, and it
 * is what lets `dev` — which has no Keycloak at all — exercise this route.
 *
 * Keycloak is OPTIONAL (T004): when it is not configured the Keycloak branch
 * simply does not exist and the guard verifies native sessions only. That is
 * "there is no personnel branch here", not a failure.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly tenantContext: TenantContext,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException({ error: 'authentication_failed' });
    }

    const kc = this.config.keycloakOptional;
    let user: AuthenticatedUser;
    try {
      const principal = await verifyLandfallToken(token, {
        sessionSecret: new TextEncoder().encode(this.config.authSessionSecret),
        // Feature 043 slice 6 (FR-050): answering "may Keycloak speak for this
        // person's organization?" requires a database lookup, and this guard —
        // which lives in `libs/auth` — has no Prisma handle. It therefore
        // REFUSES the Keycloak branch outright, stated in code rather than
        // left implicit.
        //
        // ⚠️ THIS GUARD CURRENTLY HAS NO CONSUMER. Its only one was
        // `apps/gateway/src/whoami.controller.ts`, and that app was deleted in
        // the NestJS review cleanup (it was an empty edge scaffold). core-api
        // authenticates through `SessionAuthGuard`, which holds a Prisma handle
        // and therefore CAN evaluate the Keycloak branch via
        // `KeycloakPersonnelGate`.
        //
        // It is kept rather than deleted because `libs/auth` is the shared
        // auth surface and issues #159/#173 propose mounting
        // `TenantContextMiddleware` (and with it this guard's `@CurrentTenant`
        // /`@CurrentUser` decorators) inside core-api. If that lands, give the
        // guard the gate — do not relax this branch to "accept everyone".
        ...(kc
          ? {
              keycloak: {
                ...keycloakVerifyInput(kc.url, kc.realm),
                authorize: refuseAllKeycloakOrganizations,
              },
            }
          : {}),
      });
      user = {
        sub: principal.sub,
        email: principal.email,
        roles: principal.roles ?? [],
      };
    } catch (error) {
      this.logger.debug(
        `JWT verification failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Uniform with every other authentication refusal in the platform
      // (FR-029): the shape must not tell the caller which check failed.
      throw new UnauthorizedException({ error: 'authentication_failed' });
    }

    request.user = user;
    request.tenantContext = this.tenantContext;
    this.tenantContext.setUserId(user.sub);
    this.tenantContext.setRoles(user.roles);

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
}
