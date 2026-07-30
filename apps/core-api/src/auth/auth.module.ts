import { Module } from '@nestjs/common';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

/**
 * Native email+password auth (feature 037): registration + login as the
 * default sign-in method. Imports OnboardingModule for the shared
 * SessionIssuer so password- and magic-link-authenticated sessions are
 * byte-identical in shape.
 */
@Module({
  imports: [OnboardingModule],
  controllers: [AuthController],
  providers: [AuthService],
})
export class PasswordAuthModule {}
