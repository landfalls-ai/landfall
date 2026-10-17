// Feature 031 US3 — self-scoped current-user profile endpoints.
//
// `GET /me` / `PATCH /me` are guarded by SessionAuthGuard ONLY (no org policy):
// the target is always the authenticated caller (`req.user.sub`). A client never
// supplies a user id, so there is no way to read or mutate another user's
// profile (Principle II, default-deny + self-scoped). Edge/guest sessions are
// rejected by the guard here (they are only valid on their incident's routes).
import { Body, Controller, Get, NotFoundException, Patch, Req, UseGuards } from '@nestjs/common';
import {
  UpdateProfileSchema,
  type MeProfile,
  type MyOrganization,
  type UpdateProfile,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { privateCache } from '../common/private-cache';
import { SessionAuthGuard, type SessionRequest } from './session-auth.guard';
import { MeService } from './me.service';
import { OrganizationsService } from '../organizations/organizations.service';

@Controller('me')
@UseGuards(SessionAuthGuard)
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly organizations: OrganizationsService,
  ) {}

  /**
   * Read the caller's own profile.
   *
   * Feature 045: the session's organization pin (`tid`) is passed through so
   * the response can name the organization THIS session belongs to. It comes
   * from the verified token and never from the request body or query.
   */
  @Get()
  get(@Req() req: SessionRequest): Promise<MeProfile> {
    return this.me.getProfile(req.user!.sub, req.user!.issuer, req.user!.tid);
  }

  /**
   * The organizations the caller already belongs to (feature 037) — lets the
   * web onboarding flow offer "join an existing organization" (pick one you're
   * already a member of) alongside "create a new one".
   */
  @Get('organizations')
  // Changes only when a membership is created, which ends in a full navigation.
  @privateCache(30, 60)
  async listOrganizations(@Req() req: SessionRequest): Promise<MyOrganization[]> {
    // req.user.sub is the Keycloak subject for SSO sessions, not the internal
    // User.id memberships.userId actually stores — resolve it first (the same
    // resolution getProfile/updateProfile already do via MeService).
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (!userId) throw new NotFoundException('User not found');
    return this.organizations.listForUser(userId);
  }

  /** Update the caller's own display name (sanitized + validated). */
  @Patch()
  update(
    @Req() req: SessionRequest,
    @Body(new ZodValidationPipe(UpdateProfileSchema)) body: UpdateProfile,
  ): Promise<MeProfile> {
    return this.me.updateProfile(req.user!.sub, body, req.user!.issuer);
  }
}
