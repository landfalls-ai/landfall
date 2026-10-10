import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { OrgSignInService } from '../tenant-idp/org-signin.service';
import { CliRefreshService } from '../tenant-idp/cli-refresh.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SwitchOrganizationService } from './switch-organization.service';
import { PasswordResetController } from './password-reset.controller';
import { PasswordResetService } from './password-reset.service';
import { EmailVerificationController } from './email-verification.controller';
import { EmailVerificationService } from './email-verification.service';
import { SignupGuardService } from './signup-guard.service';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';

/**
 * Native email+password auth (feature 037): registration + login as the
 * default sign-in method (US1/US2), plus self-serve password reset (US5).
 * Imports OnboardingModule for the shared SessionIssuer (password- and
 * magic-link-authenticated sessions stay byte-identical in shape) and
 * MailerService (reset delivery reuses the same outbound-mail transport).
 */
@Module({
  // `AuditModule` is imported for feature 045's `OrgSignInService`, which
  // records `auth.branch_unavailable` when an organization has no usable
  // authentication branch at all.
  // `OrganizationsModule` gives `AuthService` the membership lookup that lets a
  // sign-in pin itself to the caller's organization when they belong to exactly
  // one — which is what removes the "which organization?" step.
  imports: [OnboardingModule, AuditModule, OrganizationsModule],
  controllers: [AuthController, PasswordResetController, EmailVerificationController],
  providers: [
    AuthService,
    PasswordResetService,
    // specs/20261010-cost-guardrails: email verification, and the checks that run before a registration.
    EmailVerificationService,
    SignupGuardService,
    SharedRateWindow,
    SwitchOrganizationService,
    // Provided here rather than imported from `TenantIdpModule`, which is a
    // DynamicModule: importing it a second time would risk Nest instantiating
    // its controllers twice and registering duplicate routes. `OrgSignInService`
    // is stateless (Prisma + config + audit), so a second instance is free —
    // and SC-005's property is about `resolveAuthBranch` having exactly one
    // CALL SITE, which is inside that service either way.
    OrgSignInService,
    // feature 114: same precedent as `OrgSignInService` immediately above —
    // `CliRefreshService` is stateless (Prisma + config + SessionIssuer +
    // audit, all already resolvable from this module's own imports), so a
    // second instance here is free, and it is what lets both `AuthService`
    // and `SwitchOrganizationService` in this module mint/rotate the SAME
    // refresh-chain mechanism spec 104 already proved out for the CLI.
    CliRefreshService,
  ],
  // `AuthService` is exported so `DevServiceLoginModule` (issue #306) can
  // reuse its session-issuing path rather than a second, dev-only session
  // format. The other providers here stay module-private.
  exports: [AuthService],
})
export class PasswordAuthModule {}
