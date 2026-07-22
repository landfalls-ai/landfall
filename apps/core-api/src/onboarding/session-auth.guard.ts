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

/** The caller resolved from a verified native Landfall session JWT. */
export interface SessionUser {
  /** Landfall user id (JWT `sub`). */
  sub: string;
  /** Verified email address (JWT `email`). */
  email: string;
}

/** Minimal structural request shape the session guard reads/writes. */
export interface SessionRequest {
  headers: Record<string, string | string[] | undefined>;
  /** Populated by {@link SessionAuthGuard} on successful verification. */
  user?: SessionUser;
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
