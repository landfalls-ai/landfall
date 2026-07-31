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
  async getProfile(sub: string): Promise<MeProfile> {
    const user = await this.findUser(sub);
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
  async updateProfile(sub: string, input: UpdateProfile): Promise<MeProfile> {
    const clean = sanitizeDisplayName(input.displayName);
    // FR-016: reject empty / whitespace-only / letter-less names; the stored
    // value is left unchanged on rejection (we throw before any write).
    if (!clean || !/\p{L}/u.test(clean)) {
      throw new BadRequestException('Display name must contain at least one letter');
    }
    const user = await this.findUser(sub);
    if (!user) throw new NotFoundException('User not found');
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { displayName: clean },
    });
    return { displayName: updated.displayName ?? null, email: updated.email, kind: 'member' };
  }

  /**
   * Resolve a session `sub` claim to the caller's internal `User.id` — the id
   * every other tenant-scoped table (e.g. `memberships`) actually stores. A
   * native session `sub` already IS the Landfall user id; a Keycloak `sub` is
   * the `keycloakSub` and must be resolved. Returns null if no such user.
   */
  async resolveUserId(sub: string): Promise<string | null> {
    const user = await this.findUser(sub);
    return user?.id ?? null;
  }

  /**
   * Resolve the caller's User row. A native session `sub` is the Landfall user
   * id (uuid); a Keycloak `sub` is the `keycloakSub`. Try id first (guarding the
   * non-uuid case), then keycloakSub — mirrors edge.service's lookup.
   */
  private async findUser(sub: string) {
    const byId = await this.prisma.user.findUnique({ where: { id: sub } }).catch(() => null);
    if (byId) return byId;
    return this.prisma.user.findUnique({ where: { keycloakSub: sub } }).catch(() => null);
  }
}
