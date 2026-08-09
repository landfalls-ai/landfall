// dev-service-login.controller.ts — issue #306.
//
// A dev-environment-only endpoint that mints a normal session for a specific,
// pre-designated existing user with NO PASSWORD CHECK OF ANY KIND —
// authenticated instead by a server-side service token (`DevServiceLoginGuard`).
// Exists so the automated onboarding/UX-audit routine can sign in as a real
// demo user on `dev.landfalls.ai` without an automated context ever handling
// that account's actual password.
//
// Only ever mounted by `DevServiceLoginModule.register()` when
// `DEV_SERVICE_LOGIN_ENABLED=true` and not "real production" (see that
// file's `DEPLOY_ENV`/`NODE_ENV` gate). There is no code path here that runs
// in production.

import { Body, Controller, HttpCode, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { DevServiceSessionSchema, type DevServiceSession, type VerifyResult } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService } from './auth.service';
import { DevServiceLoginGuard, DEV_SERVICE_LOGIN_REJECTED } from './dev-service-login.guard';

@Controller('auth')
export class DevServiceLoginController {
  constructor(private readonly auth: AuthService) {}

  /**
   * Rate-limited like every other auth route. `DevServiceLoginGuard` runs
   * first (token + allow-list check); this handler only ever sees a request
   * that already passed both, so the one remaining failure mode — an
   * allow-listed email with no matching user row yet — gets the exact same
   * generic rejection as the guard's own checks (no oracle for "listed but
   * not yet registered" vs. "bad token" vs. "not listed").
   */
  @Post('dev-service-session')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(DevServiceLoginGuard)
  async devServiceSession(
    @Body(new ZodValidationPipe(DevServiceSessionSchema)) body: DevServiceSession,
  ): Promise<VerifyResult> {
    const result = await this.auth.devServiceSession(body.email);
    if (!result) {
      throw new UnauthorizedException(DEV_SERVICE_LOGIN_REJECTED);
    }
    return result;
  }
}
