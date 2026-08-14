import { GoneException, Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { passwordResetEmail } from '@landfall/email-templates';
import type { VerifyResult } from '@landfall/contracts';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { MailerService } from '../onboarding/mailer.service';
import { SessionIssuer } from '../onboarding/session-issuer.service';
import { CliRefreshService } from '../tenant-idp/cli-refresh.service';

/** Password-reset tokens are valid for 15 minutes and single-use, matching
 * every other single-use link in this feature (magic-link, incident share). */
const TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * Self-serve password reset (feature 037, US5). Structurally mirrors
 * MagicLinkService's request/verify shape, but on a dedicated
 * PasswordResetToken table (reset is a two-step request -> confirm flow,
 * distinct from magic-link's one-step consumption).
 */
@Injectable()
export class PasswordResetService {
  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly sessionIssuer: SessionIssuer,
    private readonly cliRefresh: CliRefreshService,
  ) {}

  /**
   * Requests a reset link for `email`. Always resolves without revealing
   * whether the address is registered or has a password set (FR-016) — a
   * mail-delivery or lookup outcome never changes the response. Only sends
   * when the account actually has a password to reset (a magic-link-only
   * account has none, so there is nothing to "forget").
   */
  async request(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user?.passwordHash) {
      return;
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    await this.prisma.passwordResetToken.create({
      data: { email, tokenHash, expiresAt },
    });

    const link = `${this.config.webBaseUrl}/?resetPassword=1&token=${rawToken}`;
    await this.mailer.send(
      email,
      passwordResetEmail({
        resetUrl: link,
        // Derived from the TTL the token was actually minted with, so the copy
        // cannot promise a lifetime the token does not have.
        expiresInMinutes: TOKEN_TTL_MS / 60_000,
      }),
    );
  }

  /**
   * Confirms a reset: the token must exist, be unconsumed, and unexpired.
   * Consumes it, sets the new password, and signs the user in immediately
   * (consistent with register's "immediately signed in" contract). A
   * missing, expired, or already-used token yields 410 Gone.
   */
  async confirm(rawToken: string, newPassword: string): Promise<VerifyResult> {
    const tokenHash = this.hashToken(rawToken);
    const now = new Date();

    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.consumedAt || record.expiresAt <= now) {
      throw new GoneException('Password reset link is invalid, expired, or already used');
    }

    await this.prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { consumedAt: now },
    });

    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    const user = await this.prisma.user.update({
      where: { email: record.email },
      data: { passwordHash },
    });

    const memberships = await this.prisma.membership.findMany({ where: { userId: user.id } });
    const accessToken = await this.sessionIssuer.signSession(user.id, user.email);
    // feature 114: mint a refresh token alongside the access token, same as
    // every other native session-issuing path — this one is always unpinned
    // (no amr/tid/sgen), matching its own signSession call above.
    const { refreshToken } = await this.cliRefresh.mint({ userId: user.id });

    return {
      accessToken,
      refreshToken,
      user: { id: user.id, email: user.email, emailVerified: user.emailVerified },
      memberships: memberships.map((m) => ({
        id: m.id,
        userId: m.userId,
        status: m.status,
        source: m.source,
      })),
    };
  }

  private hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }
}
