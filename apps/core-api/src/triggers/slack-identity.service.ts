// slack-identity.service.ts — REVERSE identity resolution: a Slack user id back
// to the `humanActorId` a panel vote would carry (Landfall Edge US8, T201;
// spec.md FR-053, `research.md` R10's first open risk).
//
// ⚠️ THIS IS THE ONE HARD NEW PIECE IN US8, AND ITS FAILURE MODE IS WHY.
// `voterKey()` + `tallyPositions()` already give one-live-vote-per-human for
// free — `voterKey` returns `human:<humanActorId>` and the tally is a
// latest-wins map keyed on it, so a person's panel vote and their Slack vote
// COLLAPSE TO ONE VOTER with no code of this feature's own. But that holds if
// and only if the inbound Slack `user.id` resolves to the SAME `humanActorId`.
//
// If it is fudged with a Slack-scoped synthetic id — `slack:U123` as a
// convenient stand-in for a human — the same person votes twice under two keys,
// the denominator is unchanged, and the proposal reaches a majority it did not
// have. THE FAILURE LOOKS LIKE CONSENSUS RATHER THAN LIKE A BUG: nothing
// errors, nothing is logged, and the room acts on a decision one person made
// twice. That is precisely what FR-028/FR-053 exist to prevent, which is why
// this file refuses rather than improvises.
//
// ── THE RESOLUTION, AND WHY IT IS TWO HOPS RATHER THAN A STORED MAPPING ────
//
//   Slack user id  --users.info-->  email  --User+Membership-->  humanActorId
//
// Only the FORWARD direction existed before this feature (Landfall email →
// Slack user id via `users.lookupByEmail`), it is computed on the PAGING path,
// it is stored only on the on-call roster projection, and it is stored only for
// PagerDuty responders — so a war-room participant who never appeared on an
// on-call roster has NO mapping at all. A stored table would therefore be
// mostly empty exactly when it is needed, and would additionally be a second
// place a person's identity lives.
//
// The second hop is the one that carries the authority. An email off a Slack
// profile is a CLAIM by a workspace, so it is matched against a real `User`
// that holds a real `Membership` OF THIS TENANT. A Slack workspace can put any
// string in a profile; it cannot manufacture a membership row.
//
// ── WHAT THIS DELIBERATELY DOES NOT DO ─────────────────────────────────────
//
// It does not create users, does not invite, does not fall back to a display
// name, and does not return a synthetic id. Every failure — no email on the
// profile, no matching user, a user with no membership here, a missing scope, a
// Slack outage — produces the SAME `unresolved`, and the caller records no
// vote. A refused vote is visible and correctable; a mis-attributed one is
// neither.

import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, withTenant } from '@landfall/persistence';
import { IntegrationsService } from '../integrations/integrations.service';
import { errorMessage } from '../common/error-message';

/** How long a resolved (or refused) mapping stays usable. Same 60 s window as
 * every other per-tenant cache on this route's path, and for the same reason:
 * the lookup is on the hot path of a public endpoint. */
export const IDENTITY_CACHE_TTL_MS = 60_000;

/** Hard bound on cached entries, so a flood cycling through Slack user ids
 * cannot grow this map without limit. */
export const MAX_CACHED_IDENTITIES = 2000;

export type SlackIdentity =
  | { resolved: true; humanActorId: string; displayName: string }
  /**
   * ⚠️ ONE REASON VOCABULARY, AND NONE OF IT REACHES THE WIRE. The reason is
   * for the operator (a log line, an audit record, the room's own timeline) so
   * "my vote did nothing" is diagnosable. The HTTP response says the same thing
   * for every value — this route must not tell a caller which Slack accounts
   * map to Landfall members.
   */
  | { resolved: false; reason: 'not-configured' | 'no-email' | 'unknown-user' | 'not-a-member' };

interface CacheEntry {
  identity: SlackIdentity;
  expiresAt: number;
}

@Injectable()
export class SlackIdentityService {
  private readonly logger = new Logger(SlackIdentityService.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
  ) {}

  /**
   * The Landfall human behind a Slack user id, within this tenant.
   *
   * Keyed by `(tenantId, slackUserId)` — never by the Slack id alone, because
   * two tenants' workspaces issue ids independently and a cross-tenant cache
   * hit would attribute one organization's vote to another's member.
   */
  async resolve(slug: string, tenantId: string, slackUserId: string): Promise<SlackIdentity> {
    const key = `${tenantId}:${slackUserId}`;
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) return cached.identity;

    const identity = await this.lookup(slug, tenantId, slackUserId);
    // Refusals are cached too, for the same TTL. Otherwise a click from someone
    // with no Landfall account — the most likely repeated caller — costs a
    // Slack API round trip every time.
    this.cache.set(key, { identity, expiresAt: now + IDENTITY_CACHE_TTL_MS });
    this.evict(now);
    return identity;
  }

  private async lookup(slug: string, tenantId: string, slackUserId: string): Promise<SlackIdentity> {
    const profile = await this.integrations.readSlackUser(slug, slackUserId).catch((error) => {
      this.logger.warn(
        `Slack profile lookup failed for tenant ${tenantId}: ${
          errorMessage(error)
        }`,
      );
      return undefined;
    });
    // `undefined` (Slack not configured for this tenant) and `unmatched` (no
    // email on the profile, a missing scope, a transport error) are the same
    // refusal to the one decision that depends on this, and are kept distinct
    // only so an operator can tell a configuration problem from a data one.
    if (!profile) return { resolved: false, reason: 'not-configured' };
    if (profile.unmatched || !profile.email) return { resolved: false, reason: 'no-email' };

    // The email is a CLAIM by the workspace. What makes it an identity is a
    // membership row in THIS tenant.
    const email = profile.email.trim().toLowerCase();
    const user = await this.prisma.user
      .findUnique({ where: { email }, select: { id: true, displayName: true, email: true } })
      .catch(() => null);
    if (!user) return { resolved: false, reason: 'unknown-user' };

    const membership = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findFirst({ where: { tenantId, userId: user.id }, select: { id: true } }),
    ).catch(() => null);
    if (!membership) return { resolved: false, reason: 'not-a-member' };

    return {
      resolved: true,
      // ⚠️ THE `User.id`, WHICH IS EXACTLY WHAT A PANEL VOTE CARRIES
      // (`ParticipantActorService.resolve` takes `humanActorId` from the
      // verified session subject, and `resolveIdentity` looks the same row up
      // by it). This equality IS the duplicate-vote guard; anything else here
      // silently doubles a person's vote.
      humanActorId: user.id,
      displayName: (user.displayName ?? '').trim() || user.email.split('@')[0] || 'Member',
    };
  }

  private evict(now: number): void {
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key);
    }
    while (this.cache.size > MAX_CACHED_IDENTITIES) {
      const oldest = this.cache.keys().next();
      if (oldest.done) return;
      this.cache.delete(oldest.value);
    }
  }

  /** Test seam: number of live cache entries. */
  get size(): number {
    return this.cache.size;
  }
}
