// ack-redeem.controller.ts — the one-click acknowledgement link from a paging
// DM (feature 055, US1 / T009).
//
// Deliberately UNGUARDED, exactly like `edge-join.controller.ts`: a paged
// responder has no Landfall session at the moment they most need to answer the
// page — they have a phone, a Slack notification, and seconds of attention.
// Requiring a sign-in here would mean the acknowledgement that exists to stop an
// escalation is gated behind the slowest thing in the responder's way. The
// short-lived, incident-and-round-bound ticket IS the credential, and
// `AckTicketService.verifyAckTicket` checks it (signature, issuer, audience,
// expiry) before `OnCallService.ackFromTicket` will touch the timeline.
//
// Everything else under oncall/* stays behind SessionAuthGuard + PoliciesGuard on
// `OnCallController` — including the in-room acknowledgement (US2), which derives
// the responder from the session precisely because it can.
import { Controller, Get, HttpCode, Param } from '@nestjs/common';
import { OnCallService } from './oncall.service';

@Controller('o/:slug/incidents/:incidentId/oncall/ack')
export class AckRedeemController {
  constructor(private readonly oncall: OnCallService) {}

  /**
   * `GET :ticket` — record the acknowledgement, once.
   *
   * A GET is what a link in a DM produces, so this is not a strictly safe verb:
   * it appends an event the first time it is followed. That is acceptable because
   * the write is idempotent by construction — an `oncall.page.acknowledged`
   * already on the timeline for this `(responderId, resolutionSeq)` makes every
   * later redemption a no-op — so a Slack link preview, a retried tap, or a
   * mail-client prefetch cannot produce a second acknowledgement or a different
   * answer (FR-004/FR-010).
   *
   * An already-acknowledged round is a 200 carrying `alreadyAcknowledged: true`,
   * never an error: the responder did what was asked of them, and telling them
   * it failed would send them looking for a problem that does not exist.
   */
  @Get(':ticket')
  @HttpCode(200)
  redeem(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('ticket') ticket: string,
  ) {
    return this.oncall.ackFromTicket(slug, incidentId, ticket);
  }
}
