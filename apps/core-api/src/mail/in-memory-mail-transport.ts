// in-memory-mail-transport.ts — the recording MailTransport for unit specs and
// local runs (pluggable-core T013, plugin-contract.md §5). Refuses to construct
// under NODE_ENV=production through the shared `assertNotProduction` guard, the
// same rule InMemoryContextDriver and InMemorySecretsBackend already follow: a
// production box configured with MAIL_TRANSPORT=memory fails at boot with a
// clear message instead of silently dropping every magic link into an array.
import { assertNotProduction } from '@landfall/config';
import type { RenderedEmail } from '@landfall/email-templates';
import {
  assertWellFormedAddress,
  MailTransport,
  type MailTransportCapabilities,
} from './mail-transport.port';
import { MAIL_FROM } from './smtp-mail-transport';

export interface RecordedMail {
  to: string;
  email: RenderedEmail;
}

export class InMemoryMailTransport extends MailTransport {
  readonly name = 'memory';
  readonly from = MAIL_FROM;
  /** Every accepted send, in order — exactly one entry per resolved `send()`. */
  readonly sent: RecordedMail[] = [];

  constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
    super();
    assertNotProduction('InMemoryMailTransport', nodeEnv);
  }

  capabilities(): MailTransportCapabilities {
    return { html: true };
  }

  async send(to: string, email: RenderedEmail): Promise<void> {
    assertWellFormedAddress(to);
    this.sent.push({ to, email: { ...email } });
  }

  /** Messages recorded for `to` (case-insensitive, as a mailbox would match). */
  sentTo(to: string): RecordedMail[] {
    const target = to.toLowerCase();
    return this.sent.filter((m) => m.to.toLowerCase() === target);
  }
}
