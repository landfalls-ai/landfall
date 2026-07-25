// edge-share.service.ts — the war room's "magic link" for edge agents (feature 021).
//
// A member mints a SHARE LINK: an HTTPS locator carrying a single-use join TICKET
// (short-lived JWT). Any MCP-capable local agent (Claude Code, Codex, …) redeems
// the ticket for a short-lived EDGE SESSION token scoped to exactly one incident
// (aud `landfall-edge` + `edge:{slug,incidentId}` claims — enforced default-deny by
// SessionAuthGuard and the realtime gateway). Single-use is EVENT-SOURCED: a
// redemption appends `edge.ticket.redeemed {jti}` to the incident timeline, and a
// jti seen there before is refused — the optimistic-concurrency append makes the
// check-then-consume atomic (a concurrent redeem of the same jti conflicts on seq,
// re-reads, and finds the jti). No new tables, no shared mutable store.
import { ConflictException, ForbiddenException, GoneException, Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { sanitizeDisplayName } from '@landfall/edge-consolidation';
import { SignJWT, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import { EDGE_SESSION_AUDIENCE, LANDFALL_SESSION_ISSUER } from '../onboarding/session-auth.guard';
import { IncidentsService } from '../incidents/incidents.service';

/** Audience claim on a (not-yet-redeemed) join ticket. Never accepted as a session. */
export const EDGE_TICKET_AUDIENCE = 'landfall-edge-ticket';
/** Timeline event recording a consumed ticket jti (single-use, event-sourced). */
export const TICKET_REDEEMED_EVENT = 'edge.ticket.redeemed';

/** Join tickets are single-use and short-lived (mirrors the magic-link TTL). */
const TICKET_TTL = '15m';
const TICKET_TTL_MS = 15 * 60 * 1000;
/** An edge session covers one investigation sitting, scoped to ONE incident. */
const EDGE_SESSION_TTL = '8h';
const EDGE_SESSION_TTL_SECONDS = 8 * 60 * 60;

/**
 * The copyable instruction block is generated from this FIXED template — no
 * incident title, message, or other user-controlled text is ever interpolated,
 * so a room name cannot become prompt injection in the pasted block.
 *
 * Deliberately minimal: the operating guidance (the investigation loop,
 * propose-only, keep-secrets-local) is injected by the `landfall` MCP server
 * itself via its `initialize` `instructions` and the `join_war_room` result —
 * so it stays versioned with the tools instead of duplicated in every paste.
 */
function instructionBlock(shareUrl: string): string {
  return [
    'Join this Landfall war room and investigate the incident:',
    shareUrl,
    '',
    'Call the "landfall" MCP tool join_war_room with this exact URL. If the landfall MCP',
    'is not configured, add it ({"command":"landfall","args":["serve"]}) and call',
    'join_war_room. It will brief you on how to investigate once you join.',
  ].join('\n');
}

@Injectable()
export class EdgeShareService {
  constructor(
    private readonly config: AppConfigService,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
  ) {}

  private get secret(): Uint8Array {
    return new TextEncoder().encode(this.config.authSessionSecret);
  }

  /**
   * Mint the agent share link for an incident: a locator URL carrying a
   * single-use join ticket, plus the fixed instruction block to paste into any
   * MCP-capable agent. Caller is an authenticated, member-authorized human
   * (guarded route) — the ticket is bound to them, this tenant, this incident.
   */
  async mint(slug: string, incidentId: string, user: { sub: string; email: string }) {
    // 404s for an unknown incident before any token is signed.
    await this.incidents.getTimeline(slug, incidentId);

    const jti = randomUUID();
    const ticket = await new SignJWT({ email: user.email, slug, incidentId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.sub)
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setAudience(EDGE_TICKET_AUDIENCE)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(TICKET_TTL)
      .sign(this.secret);

    const base = this.config.publicBaseUrl.replace(/\/$/, '');
    const shareUrl = `${base}/o/${slug}/incidents/${incidentId}/agent?ticket=${ticket}`;
    return {
      shareUrl,
      instructions: instructionBlock(shareUrl),
      expiresAt: new Date(Date.now() + TICKET_TTL_MS).toISOString(),
    };
  }

  /**
   * Redeem a join ticket for an incident-scoped edge session token. Any
   * invalid, expired, mis-bound, or already-used ticket yields 410 Gone
   * (same contract as the onboarding magic link). The ticket is the
   * credential — this runs on an unguarded route.
   */
  async redeem(slug: string, incidentId: string, ticket: string, guestDisplayName?: string) {
    let sub: string;
    let email: string;
    let jti: string;
    try {
      const { payload } = await jwtVerify(ticket, this.secret, {
        issuer: LANDFALL_SESSION_ISSUER,
        audience: EDGE_TICKET_AUDIENCE,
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
      throw new GoneException('Join ticket is invalid, expired, or already used');
    }

    // feature 024 (US3): a redeemer supplying a guestDisplayName joins as a
    // GUEST rather than the link creator — gated by the org's guest-join setting
    // (server-side; default OFF). The guest gets a distinct pseudo-identity so
    // they never impersonate the member and never inherit a member's authz.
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
      const token = await new SignJWT({ edge: { slug, incidentId }, kind: 'guest', name: guestName })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(guestId)
        .setIssuer(LANDFALL_SESSION_ISSUER)
        .setAudience(EDGE_SESSION_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime(EDGE_SESSION_TTL)
        .sign(this.secret);
      return {
        token,
        tokenType: 'bearer',
        expiresIn: EDGE_SESSION_TTL_SECONDS,
        humanActorId: guestId,
        kind: 'guest',
        displayName: guestName,
        slug,
        incidentId,
      };
    }

    await this.consume(slug, incidentId, sub, jti);

    const token = await new SignJWT({ email, edge: { slug, incidentId } })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setAudience(EDGE_SESSION_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(EDGE_SESSION_TTL)
      .sign(this.secret);

    return {
      token,
      tokenType: 'bearer',
      expiresIn: EDGE_SESSION_TTL_SECONDS,
      humanActorId: sub,
      kind: 'member',
      slug,
      incidentId,
    };
  }

  /**
   * Consume the jti exactly once: re-read + append under optimistic concurrency
   * so two concurrent redeems race on the seq, and the loser re-reads, sees the
   * winner's `edge.ticket.redeemed`, and gets 410.
   */
  private async consume(slug: string, incidentId: string, humanActorId: string, jti: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      const used = timeline.some(
        (e) => e.type === TICKET_REDEEMED_EVENT && (e.payload as Record<string, unknown> | null)?.['jti'] === jti,
      );
      if (used) {
        throw new GoneException('Join ticket is invalid, expired, or already used');
      }
      const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(
          slug,
          incidentId,
          { type: TICKET_REDEEMED_EVENT, expectedSeq, payload: { jti, humanActorId } },
          humanActorId,
        );
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read + retry
        throw e;
      }
    }
    throw new ConflictException('could not record ticket redemption after retries');
  }
}
