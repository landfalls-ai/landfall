import { GoneException, HttpException, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { verifyEmailEmail } from '@landfall/email-templates';
import { createHash, randomBytes } from 'node:crypto';
import { MailerService } from '../onboarding/mailer.service';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';

/** Verification links are valid for 24 hours and single use. */
export const VERIFY_TTL_HOURS = 24;
const TOKEN_TTL_MS = VERIFY_TTL_HOURS * 60 * 60 * 1000;
const RESEND_PER_HOUR = 3;

/**
 * specs/20261010-cost-guardrails (signup protection). A password signup used to be unverified forever:
 * nothing sent a link and nothing set `users.email_verified`. This sends one and consumes it. What the
 * flag then gates (AI use for accounts created after AI_REQUIRE_VERIFIED_EMAIL_SINCE) is decided in
 * `@landfall/ai-guardrails`, not here. Structurally the same as PasswordResetService.
 */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly window: SharedRateWindow,
  ) {}

  /** Mints a token and emails the link. Best effort: it never throws, so it can never fail a registration. */
  async send(userId: string, email: string): Promise<void> {
    try {
      const rawToken = randomBytes(32).toString('hex');
      await this.prisma.emailVerificationToken.create({
        data: { userId, email, tokenHash: this.hash(rawToken), expiresAt: new Date(Date.now() + TOKEN_TTL_MS) },
      });
      const verifyUrl = `${this.config.webBaseUrl}/?verifyEmail=1&token=${rawToken}`;
      await this.mailer.send(email, verifyEmailEmail({ verifyUrl, expiresInHours: VERIFY_TTL_HOURS }));
    } catch (e) {
      this.logger.warn(`could not send a verification email: ${(e as Error).message}`);
    }
  }

  /** Sends another link to a signed-in, still unverified user. At most 3 an hour. */
  async resend(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerified: true } });
    if (!user || user.emailVerified) return;
    if (!(await this.window.tryAcquire(`verify-resend:${userId}`, RESEND_PER_HOUR, 60 * 60 * 1000))) {
      throw new HttpException('A confirmation email was sent a few minutes ago. Check your inbox, or try again in an hour.', 429);
    }
    await this.send(userId, user.email);
  }

  /** Consumes a token and marks the account verified. 410 when it is unknown, used or expired. */
  async verify(token: string): Promise<{ verified: true }> {
    const row = await this.prisma.emailVerificationToken.findUnique({ where: { tokenHash: this.hash(token) } });
    if (!row || row.consumedAt || row.expiresAt.getTime() < Date.now()) {
      throw new GoneException('This confirmation link is no longer valid. Sign in and ask for a new one.');
    }
    await this.prisma.$transaction([
      this.prisma.emailVerificationToken.update({ where: { id: row.id }, data: { consumedAt: new Date() } }),
      this.prisma.user.update({ where: { id: row.userId }, data: { emailVerified: true } }),
      this.prisma.userIdentity.updateMany({ where: { userId: row.userId, provider: 'native' }, data: { emailVerified: true } }),
    ]);
    return { verified: true };
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
