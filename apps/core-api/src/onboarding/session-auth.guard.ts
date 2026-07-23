import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { jwtVerify } from 'jose';

/** Issuer claim stamped on (and required of) native Landfall session tokens. */
export const LANDFALL_SESSION_ISSUER = 'landfall-core';

/**
 * Audience claim marking an incident-scoped EDGE session token (feature 021,
 * minted by ticket redemption). Such a token authenticates the same human but
 * is only honored on routes bound to its one slug + incident — default-deny
 * everywhere else. Kept here so guard + realtime gateway share one definition.
 */
export const EDGE_SESSION_AUDIENCE = 'landfall-edge';

/** The one-incident scope carried by an edge session token. */
export interface EdgeScope {
  slug: string;
  incidentId: string;
}

/** The caller resolved from a verified native Landfall session JWT. */
export interface SessionUser {
  /** Landfall user id (JWT `sub`). */
  sub: string;
  /** Verified email address (JWT `email`). */
  email: string;
  /** Present iff the token is an incident-scoped edge session (021). */
  edge?: EdgeScope;
}

/** Minimal structural request shape the session guard reads/writes. */
export interface SessionRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Route params (Express) — used to enforce edge-token scoping. */
  params?: Record<string, string | undefined>;
  /** Populated by {@link SessionAuthGuard} on successful verification. */
  user?: SessionUser;
}

/**
 * Reads the edge scope out of verified JWT claims, or undefined for a plain
 * session token. A token carrying the edge audience with malformed scope
 * claims is treated as invalid by callers (never silently widened).
 */
export function edgeScopeFromClaims(payload: Record<string, unknown>): EdgeScope | undefined | 'invalid' {
  const aud = payload['aud'];
  const isEdgeAud = aud === EDGE_SESSION_AUDIENCE || (Array.isArray(aud) && aud.includes(EDGE_SESSION_AUDIENCE));
  const edge = payload['edge'] as { slug?: unknown; incidentId?: unknown } | undefined;
  if (aud === undefined && edge === undefined) {
    return undefined; // plain session token
  }
  if (isEdgeAud && typeof edge?.slug === 'string' && typeof edge?.incidentId === 'string') {
    return { slug: edge.slug, incidentId: edge.incidentId };
  }
  // Any other audience (e.g. an unredeemed join ticket) or malformed scope:
  // never widen to a full session — fail closed.
  return 'invalid';
}

/**
 * Verifies the short-lived native **Landfall session JWT** (HS256, signed with
 * `authSessionSecret`) issued by the magic-link flow, and attaches
 * `request.user = { sub, email }`.
 *
 * This is the native-session guard for the app-level onboarding path. It is
 * distinct from the Keycloak {@link @landfall/auth#JwtAuthGuard} used for
 * enterprise SSO. Default-deny: any missing/invalid/incomplete token yields
 * an {@link UnauthorizedException}.
 */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  private readonly logger = new Logger(SessionAuthGuard.name);

  constructor(private readonly config: AppConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();

    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing session token');
    }

    const secret = new TextEncoder().encode(this.config.authSessionSecret);

    try {
      const { payload } = await jwtVerify(token, secret, {
        issuer: LANDFALL_SESSION_ISSUER,
      });
      if (!payload.sub || typeof payload['email'] !== 'string') {
        throw new Error('session token is missing sub/email claims');
      }
      const scope = edgeScopeFromClaims(payload as Record<string, unknown>);
      if (scope === 'invalid') {
        throw new Error('token audience/scope is not a valid session');
      }
      if (scope) {
        // Edge session (021): only honored on routes bound to ITS incident.
        const params = request.params ?? {};
        const slug = params['slug'];
        const incidentId = params['incidentId'] ?? params['id'];
        if (slug !== scope.slug || incidentId !== scope.incidentId) {
          throw new Error('edge session not valid for this resource');
        }
        request.user = { sub: payload.sub, email: payload['email'], edge: scope };
        return true;
      }
      request.user = { sub: payload.sub, email: payload['email'] };
      return true;
    } catch (error) {
      this.logger.debug(
        `Session token verification failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new UnauthorizedException('Invalid session token');
    }
  }

  private extractBearerToken(request: SessionRequest): string | undefined {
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
