import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AcceptInvitationSchema,
  CreateInvitationSchema,
  type AcceptInvitation,
  type CreateInvitation,
  type Invitation,
  type VerifyResult,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  SessionAuthGuard,
  type SessionRequest,
} from '../onboarding/session-auth.guard';
import { InvitationsService } from './invitations.service';

/**
 * Teammate invitation endpoints (US3). The tenant-scoped routes live under the
 * workspace slug and require a native session; `accept` is public (the invitee
 * may not yet have an account).
 */
@Controller()
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  /** Invite a teammate by email + role (owner/admin; 402 if over seat limit). */
  @Post('o/:slug/invitations')
  @HttpCode(201)
  @UseGuards(SessionAuthGuard)
  async invite(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(CreateInvitationSchema)) body: CreateInvitation,
    @Req() req: SessionRequest,
  ): Promise<Invitation> {
    return this.invitations.invite(req.user!.sub, slug, body);
  }

  /** List the tenant's invitations (any active member). */
  @Get('o/:slug/invitations')
  @UseGuards(SessionAuthGuard)
  async list(
    @Param('slug') slug: string,
    @Req() req: SessionRequest,
  ): Promise<Invitation[]> {
    return this.invitations.list(req.user!.sub, slug);
  }

  /** Revoke a pending invitation (owner/admin). */
  @Delete('o/:slug/invitations/:id')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard)
  async revoke(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.invitations.revoke(req.user!.sub, slug, id);
  }

  /** Accept an invitation; returns a scoped session, the user and memberships. */
  @Post('invitations/accept')
  @HttpCode(200)
  async accept(
    @Body(new ZodValidationPipe(AcceptInvitationSchema)) body: AcceptInvitation,
  ): Promise<VerifyResult> {
    return this.invitations.accept(body);
  }
}
