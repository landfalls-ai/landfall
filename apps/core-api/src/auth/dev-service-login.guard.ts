// dev-service-login.guard.ts — the trust boundary for issue #306's dev-only
// passwordless service-login endpoint.
//
// TWO invariants this guard must never lose, mirrored from feature 040's
// `SnsSignatureGuard` (the codebase's other "public-shaped, machine-to-machine
// auth" endpoint):
//
//   1. THE REJECTION BODY IS UNIFORM AND REASON-FREE. A bad token, a missing
//      token, and a non-allow-listed email all return the exact same body —
//      distinguishing them would hand an unauthenticated caller an oracle for
//      probing which check it tripped.
//   2. IT FAILS CLOSED. An unconfigured (empty) service token never matches
//      anything, however this guard is called — "no token configured" must
//      never mean "accept any token".
//
// The bigger gate — this route not existing at all unless
// `DEV_SERVICE_LOGIN_ENABLED=true` and `NODE_ENV !== 'production'` — lives in
// `DevServiceLoginModule.register()`, not here. This guard is defense in
// depth on top of that, not a substitute for it.

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { AppConfigService } from '@landfall/config';

/** The single, reason-free body every rejection returns. */
export const DEV_SERVICE_LOGIN_REJECTED = { error: 'unauthorized' } as const;

interface DevServiceLoginRequest {
  headers: Record<string, string | string[] | undefined>;
  body?: { email?: unknown };
}

@Injectable()
export class DevServiceLoginGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<DevServiceLoginRequest>();
    const { token, allowedEmails } = this.config.devServiceLogin;

    const provided = request.headers['x-service-token'];
    if (typeof provided !== 'string' || !constantTimeEquals(token, provided)) {
      throw new UnauthorizedException(DEV_SERVICE_LOGIN_REJECTED);
    }

    const email = request.body?.email;
    if (typeof email !== 'string' || !allowedEmails.includes(email.toLowerCase())) {
      throw new UnauthorizedException(DEV_SERVICE_LOGIN_REJECTED);
    }

    return true;
  }
}

/**
 * Constant-time compare, not `===` (per the issue's own acceptance criteria).
 * An empty `expected` (the unconfigured-token default) always fails, and a
 * length mismatch is checked before `timingSafeEqual` since that function
 * throws — not fails — on differing buffer lengths.
 */
function constantTimeEquals(expected: string, provided: string): boolean {
  if (expected.length === 0) return false;
  const expectedBuf = Buffer.from(expected);
  const providedBuf = Buffer.from(provided);
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}
