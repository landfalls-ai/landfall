import { GoneException, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import type { Membership, User, VerifyResult } from '@landfall/contracts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createTransport, type Transporter } from 'nodemailer';
import { SignJWT } from 'jose';
import { LANDFALL_SESSION_ISSUER } from './session-auth.guard';

/** Magic-link tokens are valid for 15 minutes and single-use (FR-011). */
const TOKEN_TTL_MS = 15 * 60 * 1000;

/** Native Landfall session JWTs are short-lived. */
const SESSION_TTL = '1h';

/** From address for outbound magic-link mail. */
const MAIL_FROM = 'Landfall <no-reply@landfall.app>';

/**
 * App-level passwordless onboarding auth (US2). Issues single-use magic links
 * over SMTP and, on verification, upserts the native user and mints a
 * short-lived Landfall session JWT (HS256). Enterprise SSO stays on Keycloak and is
 * unaffected by this flow.
 */
@Injectable()
export class MagicLinkService {
  private readonly logger = new Logger(MagicLinkService.name);
  private readonly transporter: Transporter;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {
    const { host, port, user, password } = this.config.smtp;
    // MailHog locally (unauthenticated); real providers (Gmail, SES, etc.) need auth.
    this.transporter = createTransport({
      host,
      port,
      secure: false,
      ...(user && password ? { auth: { user, pass: password } } : {}),
    });
  }

  /**
   * Requests a magic link for `email`. Always resolves without revealing
   * whether the address is known or is allowlisted (no account enumeration):
   * the caller receives a 202 regardless in every case. A mail-delivery
   * failure is logged, not surfaced. Request volume is bounded by the
   * per-IP throttle on the controller endpoint, not here — an earlier
   * per-email cooldown was tried and reverted: it silently broke the
   * ordinary "request another link shortly after" pattern (e.g. a second
   * sign-in a minute later), with no way to signal the drop back to a real
   * caller without also signalling it to an enumerating attacker.
   */
  async request(email: string): Promise<void> {
    const allowlist = this.config.magicLinkAllowedEmails;
    if (allowlist.length > 0 && !allowlist.includes(email.toLowerCase())) {
      this.logger.warn(`Magic-link request for non-allowlisted email (silently dropped)`);
      return;
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    await this.prisma.magicLinkToken.create({
      data: { email, tokenHash, expiresAt },
    });

    const link = `${this.config.webBaseUrl}/onboarding/verify?token=${rawToken}`;

    try {
      await this.transporter.sendMail({
        to: email,
        from: MAIL_FROM,
        subject: 'Your Landfall sign-in link',
        text: `Sign in to Landfall using this link (valid for 15 minutes):\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
        html: `<p>Sign in to Landfall using this link (valid for 15 minutes):</p><p><a href="${link}">Sign in to Landfall</a></p><p>If you did not request this, you can ignore this email.</p>`,
      });
    } catch (error) {
      // Swallow to preserve the non-enumerable 202 contract; operators see logs.
      this.logger.error(
        `Failed to send magic-link email: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Verifies a raw magic-link token: it must exist, be unconsumed, and be
   * unexpired. Consumes it, upserts the (native) user with `emailVerified`,
   * and returns a session token plus the user's memberships. A missing,
   * expired, or already-used token yields 410 Gone.
   */
  async verify(rawToken: string): Promise<VerifyResult> {
    const tokenHash = this.hashToken(rawToken);
    const now = new Date();

    const record = await this.prisma.magicLinkToken.findUnique({
      where: { tokenHash },
    });

    if (!record || record.consumedAt || record.expiresAt <= now) {
      throw new GoneException('Magic link is invalid, expired, or already used');
    }

    await this.prisma.magicLinkToken.update({
      where: { id: record.id },
      data: { consumedAt: now },
    });

    // Upsert the native user. keycloakSub carries a `native:<uuid>` marker so
    // the app-level identity never collides with Keycloak-issued subjects.
    const user = await this.prisma.user.upsert({
      where: { email: record.email },
      update: { emailVerified: true },
      create: {
        email: record.email,
        emailVerified: true,
        keycloakSub: `native:${randomUUID()}`,
      },
    });

    const memberships = await this.prisma.membership.findMany({
      where: { userId: user.id },
    });

    const accessToken = await this.signSession(user.id, user.email);

    const userDto: User = {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
    };

    const membershipDtos: Membership[] = memberships.map((m) => ({
      id: m.id,
      userId: m.userId,
      status: m.status,
      source: m.source,
    }));

    return { accessToken, user: userDto, memberships: membershipDtos };
  }

  private hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  private async signSession(sub: string, email: string): Promise<string> {
    const secret = new TextEncoder().encode(this.config.authSessionSecret);
    return new SignJWT({ email })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(LANDFALL_SESSION_ISSUER)
      .setIssuedAt()
      .setExpirationTime(SESSION_TTL)
      .sign(secret);
  }
}
