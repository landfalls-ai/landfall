// ack-ticket.service.ts — the credential behind the one-click acknowledgement
// link in a paging DM (feature 055, US1 / research.md R1).
//
// A paged responder has no Landfall session at the moment they most need to
// answer — they have a phone, a Slack notification, and seconds of attention.
// So the link itself carries the authority: a short-lived signed JWT naming
// exactly one incident, one responder, and one paging round. This mirrors
// feature 021's join ticket (`apps/core-api/src/edge/edge-share.service.ts`) —
// same library (`jose`), same signing key, same "the ticket IS the credential
// on an otherwise unguarded route" shape — with a DEDICATED audience so an ack
// ticket can never be presented as a session, an edge session, or a join
// ticket, and vice versa.
//
// WHAT THIS DELIBERATELY DOES NOT DO: single-use. The ticket carries no state
// and is never marked consumed. At-most-once is decided downstream, by the
// incident's own timeline — an `oncall.page.acknowledged` already recorded for
// this `(responderId, resolutionSeq)` makes a second redemption a no-op
// (research.md R2, `libs/oncall/src/ack.ts`). A ticket that stays valid for its
// full TTL is therefore harmless and, for a responder who clicks twice on a
// flaky connection, is the behaviour we want.
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { SignJWT, jwtVerify } from 'jose';
import { LANDFALL_SESSION_ISSUER } from '../onboarding/session-auth.guard';

/**
 * Audience claim on an acknowledgement ticket. Never accepted as a session, an
 * edge session, or a join ticket — and none of those are accepted here, because
 * `jwtVerify` is always given this exact audience.
 */
export const ACK_TICKET_AUDIENCE = 'landfall-oncall-ack-ticket';

/**
 * 24 hours (research.md R1): long enough to survive a responder who checks
 * their phone well after the page, short enough that a forwarded DM or a
 * compromised Slack workspace is not a standing way in. The round-scoping in
 * `resolveAckState` bounds the damage further — a ticket for a superseded round
 * acknowledges nothing that matters.
 */
const ACK_TICKET_TTL = '24h';

/** The claims an ack ticket carries. Ephemeral — nothing here is persisted. */
export interface AckTicketClaims {
  incidentId: string;
  responderId: string;
  resolutionSeq: number;
}

/**
 * ONE message for every rejection cause — bad signature, wrong audience, wrong
 * issuer, expired, malformed claims. The redemption route is unauthenticated
 * and enumerable, so a caller must not be able to tell "this ticket expired"
 * (a real ticket exists) from "this signature is wrong" (it does not).
 */
const REJECTION = 'Acknowledgement link is invalid or expired';

@Injectable()
export class AckTicketService {
  constructor(private readonly config: AppConfigService) {}

  private get secret(): Uint8Array {
    return new TextEncoder().encode(this.config.authSessionSecret);
  }

  /**
   * Mint the ticket embedded in the page DM's acknowledgement link. Called on
   * the paging path, where the incident, the responder, and the round are all
   * already resolved — so the ticket asserts nothing the pager did not know.
   */
  async mintAckTicket(incidentId: string, responderId: string, resolutionSeq: number): Promise<string> {
    if (!incidentId || !responderId) {
      throw new Error('ack ticket requires an incidentId and a responderId');
    }
    if (!Number.isInteger(resolutionSeq) || resolutionSeq < 0) {
      throw new Error('ack ticket requires a non-negative integer resolutionSeq');
    }
    return new SignJWT({ incidentId, responderId, resolutionSeq })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setAudience(ACK_TICKET_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(ACK_TICKET_TTL)
      .sign(this.secret);
  }

  /**
   * The full one-click acknowledgement URL to put in a paging DM — the ticket
   * plus the route that redeems it (`AckRedeemController`).
   *
   * URL construction lives here, next to the credential it carries, so the
   * ticket and the address that accepts it can never drift apart; the paging
   * path just asks for a link. Path segments are encoded because they land in a
   * URL a human will click: `slug` and `incidentId` are validated elsewhere, but
   * a link is the wrong place to rely on that.
   */
  async mintAckLink(
    slug: string,
    incidentId: string,
    responderId: string,
    resolutionSeq: number,
  ): Promise<string> {
    const ticket = await this.mintAckTicket(incidentId, responderId, resolutionSeq);
    const base = this.config.publicBaseUrl.replace(/\/$/, '');
    return `${base}/o/${encodeURIComponent(slug)}/incidents/${encodeURIComponent(incidentId)}/oncall/ack/${ticket}`;
  }

  /**
   * Verify signature, issuer, audience and expiry, and return the claims.
   * Throws `UnauthorizedException` with a fixed message on ANY failure.
   *
   * Claim types are re-checked after verification rather than trusted: a valid
   * signature proves this deployment minted the token, not that the payload has
   * the shape the caller is about to destructure. A `resolutionSeq` that
   * arrived as a string would otherwise compare unequal to every real round and
   * silently discard a genuine acknowledgement.
   */
  async verifyAckTicket(token: string): Promise<AckTicketClaims> {
    try {
      const { payload } = await jwtVerify(token, this.secret, {
        issuer: LANDFALL_SESSION_ISSUER,
        audience: ACK_TICKET_AUDIENCE,
      });
      const incidentId = payload['incidentId'];
      const responderId = payload['responderId'];
      const resolutionSeq = payload['resolutionSeq'];
      if (
        typeof incidentId !== 'string' ||
        !incidentId ||
        typeof responderId !== 'string' ||
        !responderId ||
        typeof resolutionSeq !== 'number' ||
        !Number.isInteger(resolutionSeq)
      ) {
        throw new Error('ack ticket claims are malformed');
      }
      return { incidentId, responderId, resolutionSeq };
    } catch {
      throw new UnauthorizedException(REJECTION);
    }
  }
}
