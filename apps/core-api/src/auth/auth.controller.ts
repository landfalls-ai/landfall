import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  LoginSchema,
  RegisterSchema,
  type Login,
  type Register,
  type VerifyResult,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService } from './auth.service';

/** Native email+password auth endpoints (feature 037, US1/US2). */
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Register a new account; immediately signed in on success (FR-001). */
  @Post('register')
  @HttpCode(201)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async register(
    @Body(new ZodValidationPipe(RegisterSchema)) body: Register,
  ): Promise<VerifyResult> {
    return this.auth.register(body.email, body.password);
  }

  /** Sign in with email + password (FR-003/FR-004). */
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body(new ZodValidationPipe(LoginSchema)) body: Login): Promise<VerifyResult> {
    return this.auth.login(body.email, body.password);
  }
}
