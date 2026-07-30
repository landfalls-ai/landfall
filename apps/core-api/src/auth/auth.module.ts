import { Module } from '@nestjs/common';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordResetController } from './password-reset.controller';
import { PasswordResetService } from './password-reset.service';

/**
 * Native email+password auth (feature 037): registration + login as the
 * default sign-in method (US1/US2), plus self-serve password reset (US5).
 * Imports OnboardingModule for the shared SessionIssuer (password- and
 * magic-link-authenticated sessions stay byte-identical in shape) and
 * MailerService (reset delivery reuses the same outbound-mail transport).
 */
@Module({
  imports: [OnboardingModule],
  controllers: [AuthController, PasswordResetController],
  providers: [AuthService, PasswordResetService],
})
export class PasswordAuthModule {}
