// incident-share.controller.ts — feature 037 (US3/US4): mint a human-facing
// share link for an incident (guarded, member-authorized) and redeem either
// a human-share or invite ticket (unguarded — the ticket is the credential,
// mirroring edge-join.controller.ts's contract).
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  HUMAN_SHARE_TICKET_AUDIENCE,
  INCIDENT_INVITE_TICKET_AUDIENCE,
  IncidentShareService,
} from './incident-share.service';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MailerService } from '../onboarding/mailer.service';

interface RedeemBody {
  ticket?: string;
  guestDisplayName?: string;
}

@Controller('o/:slug/incidents/:incidentId/share')
export class IncidentShareController {
  constructor(
    private readonly shares: IncidentShareService,
    private readonly mailer: MailerService,
  ) {}

  /** Mint a human-facing share link on demand (US4). Guarded: only an
   * authenticated member of this incident's org may generate one. */
  @Post()
  @HttpCode(201)
  @UseGuards(SessionAuthGuard)
  async mint(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
  ) {
    return this.shares.mint(
      slug,
      incidentId,
      { sub: req.user!.sub, email: req.user!.email },
      HUMAN_SHARE_TICKET_AUDIENCE,
    );
  }

  /**
   * Mint + email an incident-scoped invite (US3 — magic-link's repurposed
   * successor). Guarded: called by a member right after creating an incident
   * (or, in future, an on-call-paging integration), never auto-triggered
   * from inside incident creation itself — keeping IncidentsModule and this
   * module free of a circular dependency, and keeping "who gets emailed"
   * explicit rather than an invisible side effect of every creation.
   * Defaults to the caller's own email when none is given.
   */
  @Post('invite')
  @HttpCode(202)
  @UseGuards(SessionAuthGuard)
  async invite(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
    @Body() body: { email?: string },
  ) {
    const recipient = body?.email?.trim() || req.user!.email;
    const { shareUrl } = await this.shares.mint(
      slug,
      incidentId,
      { sub: req.user!.sub, email: req.user!.email },
      INCIDENT_INVITE_TICKET_AUDIENCE,
    );
    await this.mailer.send(
      recipient,
      'You have been invited to a Landfall incident',
      `Join this incident directly (valid for 15 minutes):\n\n${shareUrl}`,
      `<p>Join this incident directly (valid for 15 minutes):</p><p><a href="${shareUrl}">Open incident</a></p>`,
    );
  }

  /** Redeem a share/invite ticket. Unguarded — the ticket itself is the
   * credential (mirrors the onboarding magic-link verify contract). */
  @Post('redeem')
  @HttpCode(200)
  async redeem(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: RedeemBody,
  ) {
    if (!body?.ticket || typeof body.ticket !== 'string') {
      throw new BadRequestException('ticket required');
    }
    return this.shares.redeem(slug, incidentId, body.ticket, body.guestDisplayName);
  }
}
