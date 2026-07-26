// Feature 031 US3 — self-scoped current-user profile endpoints.
//
// `GET /me` / `PATCH /me` are guarded by SessionAuthGuard ONLY (no org policy):
// the target is always the authenticated caller (`req.user.sub`). A client never
// supplies a user id, so there is no way to read or mutate another user's
// profile (Principle II, default-deny + self-scoped). Edge/guest sessions are
// rejected by the guard here (they are only valid on their incident's routes).
import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { UpdateProfileSchema, type MeProfile, type UpdateProfile } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from './session-auth.guard';
import { MeService } from './me.service';

@Controller('me')
@UseGuards(SessionAuthGuard)
export class MeController {
  constructor(private readonly me: MeService) {}

  /** Read the caller's own profile. */
  @Get()
  get(@Req() req: SessionRequest): Promise<MeProfile> {
    return this.me.getProfile(req.user!.sub);
  }

  /** Update the caller's own display name (sanitized + validated). */
  @Patch()
  update(
    @Req() req: SessionRequest,
    @Body(new ZodValidationPipe(UpdateProfileSchema)) body: UpdateProfile,
  ): Promise<MeProfile> {
    return this.me.updateProfile(req.user!.sub, body);
  }
}
