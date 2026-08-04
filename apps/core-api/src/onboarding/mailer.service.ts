import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import type { RenderedEmail } from '@landfall/email-templates';
import { createTransport, type Transporter } from 'nodemailer';

/** From address for all outbound Landfall mail. */
const MAIL_FROM = 'Landfall <no-reply@landfall.app>';

/**
 * Shared outbound-mail transport (SMTP via nodemailer). Extracted from
 * MagicLinkService so the incident-invite link (037, US3) can send email
 * without duplicating transporter setup. A delivery failure is logged, never
 * thrown — callers that must preserve a non-enumerable response contract
 * (e.g. "always 202") already swallow this at the call site.
 *
 * It takes a whole `RenderedEmail` rather than loose subject/text/html
 * arguments so a caller cannot compose a message here: every outbound email is
 * a template in `@landfall/email-templates`, which is what keeps them all in
 * the landing page's design system and keeps a text/plain alternative
 * mandatory rather than optional.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly transporter: Transporter;

  constructor(config: AppConfigService) {
    const { host, port, user, password } = config.smtp;
    this.transporter = createTransport({
      host,
      port,
      secure: false,
      ...(user && password ? { auth: { user, pass: password } } : {}),
    });
  }

  async send(to: string, email: RenderedEmail): Promise<void> {
    try {
      await this.transporter.sendMail({
        to,
        from: MAIL_FROM,
        subject: email.subject,
        text: email.text,
        html: email.html,
      });
    } catch (error) {
      this.logger.error(
        `Failed to send mail: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
