import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  verifyLandfallToken,
  keycloakVerifyInput,
  edgeScopeFromClaims,
  LANDFALL_SESSION_ISSUER,
  EDGE_SESSION_AUDIENCE,
  type EdgeScope,
  type PrincipalKind,
} from '@landfall/auth';

// Re-exported for the modules that historically imported these from the guard
// (edge-share.service, realtime.gateway) — one source of truth now lives in
// @landfall/auth (feature 024, US1).
export { LANDFALL_SESSION_ISSUER, EDGE_SESSION_AUDIENCE, edgeScopeFromClaims };
export type { EdgeScope };

/** The caller resolved from a verified token (native session OR Keycloak). */
export interface SessionUser {
  /** Landfall user id (native `sub`) or Keycloak subject. */
  sub: string;
  /** Verified email address, when present. */
  email: string;
  /** Human name, when the token carried one (Keycloak `name`). */
  displayName?: string;
  /** member | guest — drives capability + display. */
  kind?: PrincipalKind;
  /** Present iff the token is an incident-scoped edge/guest session (021/024). */
  edge?: EdgeScope;
}

/** Minimal structural request shape the session guard reads/writes. */
export interface SessionRequest {
  headers: Record<string, string | string[] | undefined>;
  params?: Record<string, string | undefined>;
  user?: SessionUser;
}

/**
 * Authenticates `Authorization: Bearer` against the unified verifier
 * (@landfall/auth): a native HS256 Landfall session OR a Keycloak RS256 access
 * token (the CLI's OAuth 2.1 + PKCE flow). Edge/guest sessions stay scoped to
 * their one incident. Default-deny on any missing/invalid/mis-scoped token.
 */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  private readonly logger = new Logger(SessionAuthGuard.name);

  constructor(private readonly config: AppConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const token = this.extractBearerToken(request);
    if (!token) throw new UnauthorizedException('Missing session token');

    try {
      const kc = this.config.keycloak;
      const principal = await verifyLandfallToken(token, {
        sessionSecret: new TextEncoder().encode(this.config.authSessionSecret),
        keycloak: keycloakVerifyInput(kc.url, kc.realm),
      });
      if (principal.edge) {
        // Edge/guest session (021/024): only valid on routes bound to ITS incident.
        const params = request.params ?? {};
        const slug = params['slug'];
        const incidentId = params['incidentId'] ?? params['id'];
        if (slug !== principal.edge.slug || incidentId !== principal.edge.incidentId) {
          throw new Error('edge session not valid for this resource');
        }
      }
      request.user = {
        sub: principal.sub,
        email: principal.email ?? '',
        displayName: principal.displayName,
        kind: principal.kind,
        ...(principal.edge ? { edge: principal.edge } : {}),
      };
      return true;
    } catch (error) {
      this.logger.debug(
        `Session token verification failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new UnauthorizedException('Invalid session token');
    }
  }

  private extractBearerToken(request: SessionRequest): string | undefined {
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    if (!value) return undefined;
    const [scheme, token] = value.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) return undefined;
    return token.trim();
  }
}
