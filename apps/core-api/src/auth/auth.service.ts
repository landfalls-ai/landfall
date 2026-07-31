import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '@landfall/persistence';
import type { Membership, User, VerifyResult } from '@landfall/contracts';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { NATIVE_ISSUER, recordUserIdentity } from '../tenant-idp/identity-dual-write';

/**
 * A hash of a value nobody will ever submit, verified on every unknown-email
 * login attempt so the response takes the same shape of time as a real
 * wrong-password attempt — argon2.verify is the expensive step here, and
 * skipping it for unknown emails would let a timing side-channel confirm
 * account existence even though the response body itself is identical (FR-004).
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/**
 * Native email+password auth (feature 037, US1/US2). Email is the sole login
 * identifier (User.email, already unique + citext) — no separate username.
 * Sessions are issued via the shared SessionIssuer so a password-authenticated
 * session is byte-identical in shape to a magic-link-authenticated one.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionIssuer: SessionIssuer,
  ) {}

  /**
   * Registers a new native account, or "claims" a password on an existing
   * passwordless account (e.g. one created earlier via magic-link) for the
   * same email. Rejects if a password is already set for that email (FR-002)
   * without revealing whether the prior account was password- or
   * magic-link-created.
   */
  async register(email: string, password: string): Promise<VerifyResult> {
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing?.passwordHash) {
      throw new ConflictException('An account with this email is already registered');
    }

    const nativeSubject = `native:${randomUUID()}`;
    const user = existing
      ? await this.prisma.user.update({ where: { id: existing.id }, data: { passwordHash } })
      : await this.prisma.user.create({
          data: { email, passwordHash, keycloakSub: nativeSubject },
        });

    // Feature 043 dual-write: the column above stays the authority through
    // slices 1-2, and this row becomes it at the read flip.
    if (!existing) {
      await recordUserIdentity(this.prisma, {
        userId: user.id,
        provider: 'native',
        issuer: NATIVE_ISSUER,
        subject: nativeSubject,
        email: user.email,
        emailVerified: user.emailVerified,
      });
    }

    return this.sessionResult(user.id, user.email, user.emailVerified);
  }

  /**
   * Verifies email + password and issues a session. Always returns the same
   * generic failure for "unknown email", "no password set" (e.g. a
   * magic-link-only account), and "wrong password" — never confirms or denies
   * whether a given email is registered (FR-004).
   */
  async login(email: string, password: string): Promise<VerifyResult> {
    const user = await this.prisma.user.findUnique({ where: { email } });

    const valid = await argon2.verify(user?.passwordHash ?? DUMMY_HASH, password).catch(() => false);
    if (!user?.passwordHash || !valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.sessionResult(user.id, user.email, user.emailVerified);
  }

  private async sessionResult(
    userId: string,
    email: string,
    emailVerified: boolean,
  ): Promise<VerifyResult> {
    const memberships = await this.prisma.membership.findMany({ where: { userId } });
    const accessToken = await this.sessionIssuer.signSession(userId, email);

    const userDto: User = { id: userId, email, emailVerified };
    const membershipDtos: Membership[] = memberships.map((m) => ({
      id: m.id,
      userId: m.userId,
      status: m.status,
      source: m.source,
    }));

    return { accessToken, user: userDto, memberships: membershipDtos };
  }
}
