import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_METADATA_KEY } from './decorators';
import type { AuthenticatedRequest } from './types';

/**
 * Coarse role guard (T018, FR-022, FR-023). Reads the roles declared by
 * {@link RequireRole} via the {@link Reflector} and allows the request only if
 * the authenticated caller holds at least one of them.
 *
 * Default-deny: when required roles are declared, a request with no user or no
 * matching role is rejected with {@link ForbiddenException}. Routes that
 * declare no roles are left untouched (authentication is {@link JwtAuthGuard}'s
 * concern).
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[] | undefined>(
      ROLES_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const userRoles = request.user?.roles ?? [];

    const allowed = requiredRoles.some((role) => userRoles.includes(role));
    if (!allowed) {
      throw new ForbiddenException('Insufficient role');
    }

    return true;
  }
}
