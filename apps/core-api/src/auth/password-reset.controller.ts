import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  PasswordResetConfirmSchema,
  PasswordResetRequestSchema,
  type PasswordResetConfirm,
  type PasswordResetRequest,
  type VerifyResult,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PasswordResetService } from './password-reset.service';

/** Self-serve password reset (feature 037, US5). */
@Controller('auth/password-reset')
export class PasswordResetController {
  constructor(private readonly resets: PasswordResetService) {}

  /** Request a reset link. Always 202 (no account enumeration — FR-016),
   * throttled like the magic-link request endpoint. */
  @Post()
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async request(
    @Body(new ZodValidationPipe(PasswordResetRequestSchema)) body: PasswordResetRequest,
  ): Promise<void> {
    await this.resets.request(body.email);
  }

  /** Confirm a reset with the emailed token + a new password; signs in immediately. */
  @Post('confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async confirm(
    @Body(new ZodValidationPipe(PasswordResetConfirmSchema)) body: PasswordResetConfirm,
  ): Promise<VerifyResult> {
    return this.resets.confirm(body.token, body.password);
  }
}
