// incident-share.service.ts — feature 037 (US3/US4): incident-scoped access
// links, modeled directly on edge-share.service.ts's mint/redeem/consume
// pattern (feature 021). Two distinct ticket audiences share this one
// service: an auto-minted, emailed "invite" (US3, magic-link's repurposed
// successor) and a member-triggered "human share" link (US4). They are NOT
// interchangeable — each redeem call only accepts its own audience — but
// redemption, consumption, and guest-gating are identical, so duplicating a
// second mint/redeem/consume trio for US4 would just be copy-paste drift risk.
import { ConflictException, ForbiddenException, GoneException, Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { sanitizeDisplayName } from '@landfall/edge-consolidation';
import { SignJWT, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import { EDGE_SESSION_AUDIENCE, LANDFALL_SESSION_ISSUER } from '../onboarding/session-auth.guard';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { IncidentsService } from './incidents.service';

/** Audience for the auto-minted, emailed incident invite (US3). */
export const INCIDENT_INVITE_TICKET_AUDIENCE = 'landfall-incident-invite-ticket';
/** Audience for a member-triggered, on-demand human share link (US4). */
export const HUMAN_SHARE_TICKET_AUDIENCE = 'landfall-human-share-ticket';
type TicketAudience = typeof INCIDENT_INVITE_TICKET_AUDIENCE | typeof HUMAN_SHARE_TICKET_AUDIENCE;

/** Timeline event recording a consumed ticket jti (single-use, event-sourced). */
export const INCIDENT_SHARE_REDEEMED_EVENT = 'incident.share.redeemed';

/** Both link types are single-use and short-lived, matching magic-link's TTL. */
const TICKET_TTL = '15m';
const TICKET_TTL_MS = 15 * 60 * 1000;
/** The same TTL in minutes, for the invite email's "valid for N minutes" copy —
 * exported so the promise in the email is derived from the ticket rather than
 * restated next to it. */
export const TICKET_TTL_MINUTES = TICKET_TTL_MS / 60_000;

export interface MintedShare {
  shareUrl: string;
  expiresAt: string;
}

@Injectable()
export class IncidentShareService {
  constructor(
    private readonly config: AppConfigService,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly sessionIssuer: SessionIssuer,
  ) {}

  private get secret(): Uint8Array {
    return new TextEncoder().encode(this.config.authSessionSecret);
  }

  /**
   * Mint an incident-scoped ticket for `audience`. Caller is trusted (either
   * an internal auto-mint on incident creation, or a guarded, member-
   * authorized controller route) — this method itself does no authz check.
   */
  async mint(
    slug: string,
    incidentId: string,
    minter: { sub: string; email: string },
    audience: TicketAudience,
  ): Promise<MintedShare> {
    const jti = randomUUID();
    const ticket = await new SignJWT({ email: minter.email, slug, incidentId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(minter.sub)
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setAudience(audience)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(TICKET_TTL)
      .sign(this.secret);

    const base = this.config.publicBaseUrl.replace(/\/$/, '');
    const shareUrl = `${base}/o/${slug}/incidents/${incidentId}/share/redeem?ticket=${ticket}`;
    return { shareUrl, expiresAt: new Date(Date.now() + TICKET_TTL_MS).toISOString() };
  }

  /**
   * Redeem a ticket of either audience for an incident-scoped session. Any
   * invalid, expired, mis-bound, or already-used ticket yields 410 Gone (same
   * contract as the onboarding magic link / edge join ticket). The ticket is
   * the credential — this runs on an unguarded route.
   */
  async redeem(slug: string, incidentId: string, ticket: string, guestDisplayName?: string) {
    let sub: string;
    let email: string;
    let jti: string;
    try {
      const { payload } = await jwtVerify(ticket, this.secret, {
        issuer: LANDFALL_SESSION_ISSUER,
        audience: [INCIDENT_INVITE_TICKET_AUDIENCE, HUMAN_SHARE_TICKET_AUDIENCE],
      });
      if (
        !payload.sub ||
        typeof payload['email'] !== 'string' ||
        typeof payload.jti !== 'string' ||
        payload['slug'] !== slug ||
        payload['incidentId'] !== incidentId
      ) {
        throw new Error('ticket claims do not match this incident');
      }
      sub = payload.sub;
      email = payload['email'];
      jti = payload.jti;
    } catch {
      throw new GoneException('Share link is invalid, expired, or already used');
    }

    // feature 024-style guest join: a redeemer supplying a guestDisplayName
    // joins as a GUEST rather than the link's minter, gated by the org's
    // guest-join setting (server-side; default OFF).
    const guestName = sanitizeDisplayName(guestDisplayName);
    if (guestName) {
      const org = await this.prisma.organization
        .findUnique({ where: { slug }, select: { guestJoinEnabled: true } })
        .catch(() => null);
      if (!org?.guestJoinEnabled) {
        throw new ForbiddenException('guest_join_disabled');
      }
      const guestId = `guest:${randomUUID()}`;
      await this.consume(slug, incidentId, guestId, jti);
      const token = await new SignJWT({
        edge: { slug, incidentId },
        kind: 'guest',
        name: guestName,
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(guestId)
        .setIssuer(LANDFALL_SESSION_ISSUER)
        .setAudience(EDGE_SESSION_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime('8h')
        .sign(this.secret);
      return {
        accessToken: token,
        kind: 'guest' as const,
        displayName: guestName,
        slug,
        incidentId,
      };
    }

    await this.consume(slug, incidentId, sub, jti);

    // An existing-account redeemer lands with a normal Landfall session,
    // authorized the ordinary way (their own org membership governs what
    // they can see) — the ticket only proved *which incident* to land in.
    const accessToken = await this.sessionIssuer.signSession(sub, email);
    return { accessToken, kind: 'member' as const, slug, incidentId };
  }

  /**
   * Consume the jti exactly once: re-read + append under optimistic
   * concurrency so two concurrent redeems race on the seq, and the loser
   * re-reads, sees the winner's `incident.share.redeemed`, and gets 410.
   */
  private async consume(
    slug: string,
    incidentId: string,
    humanActorId: string,
    jti: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      const used = timeline.some(
        (e) =>
          e.type === INCIDENT_SHARE_REDEEMED_EVENT &&
          (e.payload as Record<string, unknown> | null)?.['jti'] === jti,
      );
      if (used) {
        throw new GoneException('Share link is invalid, expired, or already used');
      }
      const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(
          slug,
          incidentId,
          { type: INCIDENT_SHARE_REDEEMED_EVENT, expectedSeq, payload: { jti, humanActorId } },
          humanActorId,
        );
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read + retry
        throw e;
      }
    }
    throw new ConflictException('could not record share-link redemption after retries');
  }
}
