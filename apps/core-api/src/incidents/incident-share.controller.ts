// incident-share.controller.ts — feature 037 (US3/US4): mint a human-facing
// share link for an incident (guarded, member-authorized) and redeem either
// a human-share or invite ticket (unguarded — the ticket is the credential,
// mirroring edge-join.controller.ts's contract).
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { incidentInviteEmail } from '@landfall/email-templates';
import {
  HUMAN_SHARE_TICKET_AUDIENCE,
  INCIDENT_INVITE_TICKET_AUDIENCE,
  IncidentShareService,
  TICKET_TTL_MINUTES,
} from './incident-share.service';
import { IncidentsService } from './incidents.service';
import { isSyntheticTimeline } from './incident-events';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MailerService } from '../onboarding/mailer.service';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';

interface RedeemBody {
  ticket?: string;
  guestDisplayName?: string;
}

@Controller('o/:slug/incidents/:incidentId/share')
export class IncidentShareController {
  constructor(
    private readonly shares: IncidentShareService,
    private readonly mailer: MailerService,
    private readonly incidents: IncidentsService,
  ) {}

  /** Mint a human-facing share link on demand (US4). Guarded: only an
   * authenticated member of this incident's org may generate one, and a
   * read-only role (a viewer) may not (issue #2408). */
  @Post()
  @HttpCode(201)
  @UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async mint(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
  ) {
    // Bound to the CALLER's email: the copied link's member path re-admits
    // the minter (open on another device); anyone else it's handed to joins
    // as a named guest or signs in as themselves.
    return this.shares.mint(slug, incidentId, req.user!.email, HUMAN_SHARE_TICKET_AUDIENCE);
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
  @UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
  @RequirePermission('member', { objectType: 'organization', param: 'slug' })
  async invite(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
    @Body() body: { email?: string },
  ) {
    // A demo room sends nothing outside the product (specs/20261002-124029-practice-rooms,
    // FR-026). This email carries the incident's id, title and severity to whatever
    // address is given, and would read as a real incident. Refused, with what to do
    // instead: everyone in the organization can already open the room.
    if (isSyntheticTimeline(await this.incidents.getTimeline(slug, incidentId))) {
      throw new ConflictException('This is a demo room, and a demo sends no email. Everyone in your organization can open it from the Incidents page, or send them the room link.');
    }
    const recipient = body?.email?.trim() || req.user!.email;
    // Bound to the RECIPIENT, not the caller: redeeming this ticket yields at
    // most the recipient's own account (or a guest join if they have none) —
    // it is never a credential for the inviter. The self-invite case falls
    // out naturally: recipient defaults to the caller's own email.
    const { shareUrl } = await this.shares.mint(
      slug,
      incidentId,
      recipient,
      INCIDENT_INVITE_TICKET_AUDIENCE,
    );
    await this.mailer.send(
      recipient,
      incidentInviteEmail({
        shareUrl,
        expiresInMinutes: TICKET_TTL_MINUTES,
        ...(await this.incidentContext(slug, incidentId)),
      }),
    );
  }

  /**
   * The incident's human-readable id, title and severity, for the invite
   * email's hero. Best-effort: an invite whose subject line is right and whose
   * link works is far better than a 500 because a projection read failed, and
   * the template already renders without any of these.
   *
   * The display id ("Acme 42") is the only identifier that goes in — never the
   * incident UUID (Principle II / feature 024), and email is exactly the wrong
   * place to leak one, since it is forwarded, archived and indexed well
   * outside our control.
   */
  private async incidentContext(
    slug: string,
    incidentId: string,
  ): Promise<{ displayId?: string; title?: string | null; severity?: string | null }> {
    try {
      const { state } = await this.incidents.getState(slug, incidentId);
      // The projection is a loose record (contracts model it as
      // `Record<string, unknown>`), so each field is taken only when it really
      // is a string — a stray object stringified into a hero headline would be
      // worse than no headline.
      const asString = (value: unknown): string | undefined =>
        typeof value === 'string' && value.trim().length > 0 ? value : undefined;
      return {
        displayId: asString(state?.displayId),
        title: asString(state?.title),
        severity: asString(state?.severity),
      };
    } catch {
      return {};
    }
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
