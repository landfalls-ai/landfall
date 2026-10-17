// member-contact.module.ts — the on-call contact details routes
// (specs/20261017-oncall-contact-details): the member's own details and the
// admin status and reveal routes. The service lives in MemberContactCoreModule.
import { Module } from '@nestjs/common';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MemberContactAdminController, MemberContactSelfController } from './member-contact.controller';
import { MemberContactCoreModule } from './member-contact-core.module';

@Module({
  imports: [MemberContactCoreModule, OnboardingModule],
  controllers: [MemberContactSelfController, MemberContactAdminController],
  providers: [SessionAuthGuard],
})
export class MemberContactModule {}
