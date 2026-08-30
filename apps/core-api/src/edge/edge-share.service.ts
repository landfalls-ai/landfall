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
import { EdgeShortLinkStore } from './edge-shortlink.store';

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
 * What a human pasting the link straight into a chat with no MCP configured
 * yet needs to bootstrap — kept OUT of the link itself and the copied text
 * (that is now the bare URL, nothing else); this is resolved on demand,
 * server-side, by GET /j/:code when it is asked for as plain text. No
 * incident title, message, or other user-controlled text is ever
 * interpolated here, so a room name cannot become prompt injection.
 *
 * The full operating guidance (the investigation loop, propose-only,
 * keep-secrets-local, when to spawn a background subagent) is injected by the
 * `landfall` MCP server itself via its `initialize` `instructions` and the
 * `join_war_room` result — this is only the one-time bootstrap for an agent
 * that does not have the MCP configured at all yet.
 */
function bootstrapInstructions(shareUrl: string): string {
  return [
    'Landfall war-room invite. Call the "landfall" MCP tool join_war_room with this exact URL:',
    shareUrl,
    '',
    'If the landfall MCP is not configured yet, add it ({"command":"landfall","args":["serve"]})',
    'and then call join_war_room. It will brief you on how to investigate once you join.',
  ].join('\n');
}

@Injectable()
export class EdgeShareService {
  constructor(
    private readonly config: AppConfigService,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly shortLinks: EdgeShortLinkStore,
  ) {}

  private get secret(): Uint8Array {
    return new TextEncoder().encode(this.config.authSessionSecret);
  }

  /**
   * Mint the agent share link for an incident: a single-use join ticket,
   * behind a short opaque code so the URL a human actually copies carries no
   * incident data or credential material in its own text — just
   * `<base>/j/<code>`. Caller is an authenticated, member-authorized human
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

    const code = await this.shortLinks.create({ slug, incidentId, ticket }, TICKET_TTL_MS / 1000);
    const base = this.config.publicBaseUrl.replace(/\/$/, '');
    const shareUrl = `${base}/j/${code}`;
    return {
      shareUrl,
      // Kept for API consumers that embed a self-contained bootstrap snippet
      // in their OWN text (e.g. oncall.service.ts's paging notification body,
      // which has nowhere else to source "how do I join" from). The war-room
      // UI's own share dialog deliberately copies `shareUrl` alone, per this
      // feature's whole point — see AgentShareDialog.tsx.
      instructions: bootstrapInstructions(shareUrl),
      expiresAt: new Date(Date.now() + TICKET_TTL_MS).toISOString(),
    };
  }

  /**
   * Resolve a short code and redeem the ticket it points at. The short-link
   * store has no slug/incidentId of its own to authorize against (that is the
   * point — the code alone means nothing without this lookup), so the 404
   * incident check that `mint` gets from `getTimeline` doesn't apply here;
   * an unknown/expired code and an unknown/expired ticket report the same
   * 410, matching the long-link path's own error contract.
   */
  async redeemShortLink(code: string, guestDisplayName?: string) {
    const entry = await this.shortLinks.resolve(code);
    if (!entry) {
      throw new GoneException('Join link is invalid, expired, or already used');
    }
    // redeem()'s own result already carries {slug, incidentId} — the CLI needs
    // them from the RESPONSE for a short link, since (unlike the long link)
    // the URL it followed never spelled them out.
    return this.redeem(entry.slug, entry.incidentId, entry.ticket, guestDisplayName);
  }

  /** The one-time MCP bootstrap text for a code, rendered on demand (never baked into the link). */
  async bootstrapText(code: string): Promise<string | null> {
    const entry = await this.shortLinks.resolve(code);
    if (!entry) return null;
    const base = this.config.publicBaseUrl.replace(/\/$/, '');
    return bootstrapInstructions(`${base}/j/${code}`);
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
