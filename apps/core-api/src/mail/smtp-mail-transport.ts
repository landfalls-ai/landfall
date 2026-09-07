// smtp-mail-transport.ts — today's outbound mail path, moved verbatim out of
// `onboarding/mailer.service.ts` (pluggable-core T012, research.md R4). The
// `createTransport` options are byte-for-byte what MailerService built before
// this seam existed: plain SMTP over `SMTP_*`, `secure: false`, and
// authentication only when BOTH user and password are set (so MailHog and
// other unauthenticated local relays keep working with the empty defaults).
import type { AppConfigService } from '@landfall/config';
import type { RenderedEmail } from '@landfall/email-templates';
import { createTransport, type Transporter } from 'nodemailer';
import {
  assertWellFormedAddress,
  MailTransport,
  MailTransportRejectedError,
  type MailTransportCapabilities,
} from './mail-transport.port';

/** From address for all outbound Landfall mail. */
export const MAIL_FROM = 'Landfall <no-reply@landfall.app>';

export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  password: string;
}

export class SmtpMailTransport extends MailTransport {
  readonly name = 'smtp';
  readonly from = MAIL_FROM;
  private readonly transporter: Transporter;

  /** Accepts either the whole config service or its `smtp` slice, so the
   * integration conformance spec can point it at MailHog without a DI graph. */
  constructor(config: AppConfigService | SmtpSettings) {
    super();
    const { host, port, user, password } = 'smtp' in config ? config.smtp : config;
    this.transporter = createTransport({
      host,
      port,
      secure: false,
      ...(user && password ? { auth: { user, pass: password } } : {}),
    });
  }

  capabilities(): MailTransportCapabilities {
    return { html: true };
  }

  async send(to: string, email: RenderedEmail): Promise<void> {
    assertWellFormedAddress(to);
    try {
      await this.transporter.sendMail({
        to,
        from: this.from,
        subject: email.subject,
        text: email.text,
        html: email.html,
      });
    } catch (error) {
      // nodemailer tags a relay's refusal of the envelope (bad recipient,
      // rejected sender) with `EENVELOPE`; that is the transport rejecting the
      // message, which the port types. Connection/auth failures are not.
      if (isEnvelopeRejection(error)) {
        throw new MailTransportRejectedError(
          `SMTP relay rejected the message to ${to}: ${error.message}`,
          to,
          { cause: error },
        );
      }
      throw error;
    }
  }
}

function isEnvelopeRejection(error: unknown): error is Error {
  return error instanceof Error && (error as { code?: unknown }).code === 'EENVELOPE';
}
