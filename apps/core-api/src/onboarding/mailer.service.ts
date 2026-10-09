import { Injectable, Logger } from '@nestjs/common';
import type { RenderedEmail } from '@landfall/email-templates';
import { MailTransport } from '../mail/mail-transport.port';
import { errorMessage } from '../common/error-message';

/**
 * Shared outbound-mail facade. Extracted from MagicLinkService so the
 * incident-invite link (037, US3) can send email without duplicating
 * transporter setup; since pluggable-core (T015, research.md R4) the actual
 * delivery lives behind the {@link MailTransport} port (SMTP by default,
 * selected by MAIL_TRANSPORT), and this class keeps its name, its `send`
 * signature and its never-throw semantics so its callers do not change.
 * A delivery failure is logged, never thrown — callers that must preserve a
 * non-enumerable response contract (e.g. "always 202") already swallow this
 * at the call site.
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

  constructor(private readonly transport: MailTransport) {}

  async send(to: string, email: RenderedEmail): Promise<void> {
    try {
      await this.transport.send(to, email);
    } catch (error) {
      this.logger.error(
        `Failed to send mail via ${this.transport.name}: ${
          errorMessage(error)
        }`,
      );
    }
  }
}
