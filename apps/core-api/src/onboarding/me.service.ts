// Feature 031 US3 — the connected user's own profile.
//
// Self-scoped: the caller is always the authenticated user (the controller
// passes `req.user.sub`, never a client-supplied id). Reads/updates the single
// `User` row; the display name is sanitized + validated before persist (FR-016).
// Users are NOT tenant-scoped (a person spans orgs), so no `withTenant` here.
//
// Feature 038 — also derives `analyticsId`, a read-only, non-reversible usage-
// analytics pseudonym, computed fresh on every call (never stored) and
// omitted entirely when `ANALYTICS_ID_SALT` is unset (contracts/
// analytics-events.md §4). `updateProfile` never accepts it: `UpdateProfile`
// (from `UpdateProfileSchema`) has no `analyticsId` field, so zod's default
// strip behavior silently drops it if a client sends one — nothing to reject.
import { createHmac } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { sanitizeDisplayName } from '@landfall/edge-consolidation';
import { AppConfigService } from '@landfall/config';
import type { MeProfile, UpdateProfile } from '@landfall/contracts';

@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  /** The caller's own profile (display name + email); never a raw id/subject. */
  async getProfile(sub: string, issuer?: SessionIssuerKind): Promise<MeProfile> {
    const user = await this.findUser(sub, issuer);
    if (!user) throw new NotFoundException('User not found');
    return {
      displayName: user.displayName ?? null,
      email: user.email,
      kind: 'member',
      analyticsId: this.deriveAnalyticsId(user.id),
    };
  }

  /**
   * `lf_<first 16 hex chars of HMAC-SHA256(salt, 'user:'+userId)>` — stable
   * for the life of the account (and of the salt), irreversible without the
   * salt (which never leaves the server). Returns `undefined` when no salt is
   * configured (data-model.md §4, §11).
   */
  private deriveAnalyticsId(userId: string): string | undefined {
    const salt = this.config.analyticsIdSalt;
    if (!salt) return undefined;
    const digest = createHmac('sha256', salt).update(`user:${userId}`).digest('hex');
    return `lf_${digest.slice(0, 16)}`;
  }

  /** Update the caller's own display name (sanitized + validated). */
  async updateProfile(
    sub: string,
    input: UpdateProfile,
    issuer?: SessionIssuerKind,
  ): Promise<MeProfile> {
    const clean = sanitizeDisplayName(input.displayName);
    // FR-016: reject empty / whitespace-only / letter-less names; the stored
    // value is left unchanged on rejection (we throw before any write).
    if (!clean || !/\p{L}/u.test(clean)) {
      throw new BadRequestException('Display name must contain at least one letter');
    }
    const user = await this.findUser(sub, issuer);
    if (!user) throw new NotFoundException('User not found');
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { displayName: clean },
    });
    return { displayName: updated.displayName ?? null, email: updated.email, kind: 'member' };
  }

  /**
   * Resolve a session `sub` claim to the caller's internal `User.id` — the id
   * every other tenant-scoped table (e.g. `memberships`) actually stores.
   *
   * `issuer` is required to disambiguate and is propagated by
   * `SessionAuthGuard` (feature 043). See {@link findUser}.
   */
  async resolveUserId(sub: string, issuer?: SessionIssuerKind): Promise<string | null> {
    const user = await this.findUser(sub, issuer);
    return user?.id ?? null;
  }

  /**
   * Resolve the caller's `User` row.
   *
   * ⚠️ SECURITY FIX (feature 043, task T013 — research Decision 3).
   *
   * This method previously tried `user.findUnique({ where: { id: sub } })`
   * FIRST and fell back to `keycloakSub`. That ordering was an impersonation
   * primitive waiting for a precondition: it was harmless only because every
   * subject in existence was either a Landfall uuid (which the caller could not
   * choose) or a Keycloak subject (which Keycloak chose). Per-tenant IdP
   * federation removes that precondition — a customer's provider mints its own
   * subjects — so an IdP configured to emit a victim's `User.id` as `sub` would
   * have resolved straight to the victim's account.
   *
   * The fix is structural rather than defensive: **an external subject is never
   * compared against a primary key.** Which lookup applies is decided by the
   * issuer, not by trying both and taking whichever hits:
   *
   *   • `native` / `tenant-oidc` — the token was MINTED BY LANDFALL and its
   *     `sub` is our own `User.id`. A primary-key lookup is correct, and the
   *     value was never attacker-chosen.
   *   • `keycloak` — a third-party token presented directly. Its `sub` is an
   *     EXTERNAL subject and is resolved only through `UserIdentity`.
   *
   * `keycloakSub` is no longer read here (task T017). It is still written
   * during slices 1-2 and is dropped by migration 0021, one release later.
   */
  private async findUser(sub: string, issuer?: SessionIssuerKind) {
    if (issuer === 'keycloak') {
      const identity = await this.prisma.userIdentity
        .findFirst({
          where: { provider: 'keycloak', subject: sub },
          select: { user: true },
        })
        .catch(() => null);
      return identity?.user ?? null;
    }
    // LANDFALL-MINTED-SUBJECT: `sub` here came from a token Landfall itself
    // signed (native or tenant-OIDC), so it IS our own `User.id` and was never
    // attacker-chosen. `identity-lookup-shape.spec.ts` requires this marker on
    // every site that resolves a subject as a primary key, so reintroducing
    // the impersonation defect means writing this claim where it is untrue.
    return this.prisma.user.findUnique({ where: { id: sub } }).catch(() => null);
  }
}

/** Which token family produced the `sub` being resolved. */
export type SessionIssuerKind = 'native' | 'keycloak' | 'tenant-oidc';
