// Feature 031 US3 — the connected user's own profile.
//
// Self-scoped: the caller is always the authenticated user (the controller
// passes `req.user.sub`, never a client-supplied id). Reads/updates the single
// `User` row; the display name is sanitized + validated before persist (FR-016).
// Users are NOT tenant-scoped (a person spans orgs), so no `withTenant` here.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import { sanitizeDisplayName } from '@landfall/edge-consolidation';
import type { MeProfile, UpdateProfile } from '@landfall/contracts';

@Injectable()
export class MeService {
  constructor(private readonly prisma: PrismaService) {}

  /** The caller's own profile (display name + email); never a raw id/subject. */
  async getProfile(sub: string): Promise<MeProfile> {
    const user = await this.findUser(sub);
    if (!user) throw new NotFoundException('User not found');
    return { displayName: user.displayName ?? null, email: user.email, kind: 'member' };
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
