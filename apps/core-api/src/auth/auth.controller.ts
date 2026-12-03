import { Body, Controller, HttpCode, Optional, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  LoginSchema,
  RegisterSchema,
  SetInitialPasswordSchema,
  SwitchOrganizationSchema,
  type Login,
  type Register,
  type SetInitialPassword,
  type SwitchOrganization,
  type SwitchOrganizationView,
  type VerifyResult,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { authenticationRefused } from '../onboarding/session-auth.guard';
import { AuthService } from './auth.service';
import { SwitchOrganizationService } from './switch-organization.service';
import { SignupGuardService } from './signup-guard.service';

/** Native email+password auth endpoints (feature 037, US1/US2). */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly switcher: SwitchOrganizationService,
    private readonly me: MeService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the controller without it.
    @Optional() private readonly signupGuard?: SignupGuardService,
  ) {}

  /**
   * Register a new account; immediately signed in on success (FR-001).
   *
   * `campaign` (paid-test measurement, 2026-10-06) is the visit's campaign
   * codes, read RAW and deliberately outside `RegisterSchema`: it is untrusted
   * analytics input, so it is never allowed to fail a registration. The
   * service keeps only the five campaign keys with valid values and drops
   * everything else (`sanitizeCampaign`).
   */
  @Post('register')
  @HttpCode(201)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async register(
    @Body(new ZodValidationPipe(RegisterSchema)) body: Register,
    @Body('campaign') campaign: unknown,
    @Body('turnstileToken') turnstileToken: unknown,
    @Req() req: { ip?: string },
  ): Promise<VerifyResult> {
    // Before the argon2 hash, the first expensive step: disposable address, optional Turnstile, per-email and per-IP limits.
    await this.signupGuard?.check({ email: body.email, ip: req.ip ?? 'unknown', turnstileToken });
    return this.auth.register(body.email, body.password, campaign);
  }

  /**
   * Sign in with email + password (FR-003/FR-004).
   *
   * Feature 045: `orgSlug` is optional. Present ⇒ the branch is re-resolved for
   * that organization and the session is pinned to it. Absent ⇒ unchanged.
   */
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body(new ZodValidationPipe(LoginSchema)) body: Login): Promise<VerifyResult> {
    return this.auth.login(body.email, body.password, body.orgSlug);
  }

  /**
   * Sets the FIRST password on the CALLER's own account (2026-10-10) — the
   * invitee/SCIM/tenant-IdP-JIT path that `register()` used to serve via its
   * now-removed "claim" branch. `SessionAuthGuard` is the proof of ownership
   * `register()` never had: the caller must already hold a valid session for
   * this exact account (e.g. the short-lived one `POST /invitations/accept`
   * just minted) rather than merely knowing its email.
   */
  @Post('set-initial-password')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async setInitialPassword(
    @Body(new ZodValidationPipe(SetInitialPasswordSchema)) body: SetInitialPassword,
    @Req() req: SessionRequest,
  ): Promise<void> {
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (!userId) throw authenticationRefused();
    await this.auth.setInitialPassword(userId, body.password);
  }

  /**
   * Move this session to another organization (feature 045, FR-025) — a
   * DISTINCT action from signing out, and never a relaxation of the pin. See
   * `switch-organization.service.ts` for the reasoning.
   *
   * The route carries no `:slug`, so a pinned session may reach it: the pin
   * assertion checks only that the session's generation is current.
   */
  @Post('switch-organization')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async switchOrganization(
    @Body(new ZodValidationPipe(SwitchOrganizationSchema)) body: SwitchOrganization,
    @Req() req: SessionRequest,
  ): Promise<SwitchOrganizationView> {
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (!userId) throw authenticationRefused();
    return this.switcher.switchTo({
      userId,
      email: req.user!.email,
      slug: body.slug,
      ...(req.user!.amr ? { amr: req.user!.amr } : {}),
    });
  }
}
