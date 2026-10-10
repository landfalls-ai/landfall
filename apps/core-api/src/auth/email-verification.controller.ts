import { BadRequestException, Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { EmailVerificationService } from './email-verification.service';

/** specs/20261010-cost-guardrails: confirm an email address, and ask for another link. */
@Controller('auth/verify-email')
export class EmailVerificationController {
  constructor(
    private readonly verification: EmailVerificationService,
    private readonly me: MeService,
  ) {}

  /** Consume the emailed token. No session needed: the link is the credential. */
  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async verify(@Body('token') token: unknown): Promise<{ verified: true }> {
    if (typeof token !== 'string' || token.length < 16 || token.length > 256) throw new BadRequestException('token is required');
    return this.verification.verify(token);
  }

  /** Ask for another link. Signed in, at most 3 an hour. */
  @Post('resend')
  @HttpCode(202)
  @UseGuards(SessionAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async resend(@Req() req: SessionRequest): Promise<void> {
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (userId) await this.verification.resend(userId);
  }
}
