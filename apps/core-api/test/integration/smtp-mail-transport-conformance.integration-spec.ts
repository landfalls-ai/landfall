// smtp-mail-transport-conformance.integration-spec.ts — runs the shared
// MailTransport conformance battery (src/mail/conformance/) against the
// production default, SmtpMailTransport, over a real MailHog relay
// (pluggable-core T016, plugin-contract.md §5: "production implementations run
// it in the integration project against real backing services").
//
// Only MailHog is started — the transport needs no Postgres/NATS/OpenFGA, and
// the whole app is not booted: the point is the transport, not the routes that
// use it (those are covered by password-reset/invitations/lifecycle-emails).
// Delivery is asserted the way every other spec reads mail here: by polling
// MailHog's `/api/v2/messages` for the recipient.
import { startMailhog, type StartedMailhog } from '@landfall/testing';
import { randomUUID } from 'node:crypto';
import type { RenderedEmail } from '@landfall/email-templates';
import {
  runMailTransportConformance,
  type DeliveredMail,
  type MailTransportConformanceHarness,
} from '../../src/mail/conformance/mail-transport-conformance';
import { SmtpMailTransport, type SmtpSettings } from '../../src/mail/smtp-mail-transport';

interface MailhogMessage {
  Created: string;
  Content: { Headers: Record<string, string[]>; Body: string };
  To: Array<{ Mailbox: string; Domain: string }>;
}

function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r\n/g, '')
    .replace(/=\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

async function rawMessagesFor(apiUrl: string, to: string): Promise<MailhogMessage[]> {
  const target = to.toLowerCase();
  const res = await fetch(`${apiUrl}/api/v2/messages?limit=500`);
  if (!res.ok) return [];
  const data = (await res.json()) as { items: MailhogMessage[] };
  return data.items
    .filter((m) => m.To.some((t) => `${t.Mailbox}@${t.Domain}`.toLowerCase() === target))
    .sort((a, b) => Date.parse(a.Created) - Date.parse(b.Created));
}

/** Poll MailHog until at least `atLeast` messages for `to` are visible, then
 * return them oldest-first. Baseline-relative: only this recipient's mail. */
async function readDelivered(
  apiUrl: string,
  to: string,
  atLeast: number,
  timeoutMs = 15_000,
): Promise<DeliveredMail[]> {
  const deadline = Date.now() + timeoutMs;
  let found: MailhogMessage[] = [];
  while (Date.now() < deadline) {
    found = await rawMessagesFor(apiUrl, to);
    if (found.length >= atLeast) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  return found.map((m) => ({
    to,
    subject: m.Content.Headers.Subject?.[0] ?? '',
    body: decodeQuotedPrintable(m.Content.Body),
  }));
}

/** SmtpMailTransport that remembers how many sends resolved per recipient, so
 * `delivered()` knows how long to wait for MailHog to catch up. Behaviour is
 * otherwise the production class's own. */
class CountingSmtpMailTransport extends SmtpMailTransport {
  readonly resolvedSends = new Map<string, number>();

  constructor(settings: SmtpSettings) {
    super(settings);
  }

  override async send(to: string, email: RenderedEmail): Promise<void> {
    await super.send(to, email);
    const key = to.toLowerCase();
    this.resolvedSends.set(key, (this.resolvedSends.get(key) ?? 0) + 1);
  }
}

describe('SmtpMailTransport conformance (MailHog)', () => {
  let mail: StartedMailhog;
  let transport: CountingSmtpMailTransport;

  beforeAll(async () => {
    mail = await startMailhog();
    transport = new CountingSmtpMailTransport({
      host: mail.smtpHost,
      port: mail.smtpPort,
      user: '',
      password: '',
    });
  }, 120_000);

  afterAll(async () => {
    await mail?.stop();
  }, 60_000);

  const harness = (): MailTransportConformanceHarness => ({
    transport,
    freshAddress: () => `conformance-${randomUUID()}@example.test`,
    delivered: (to) =>
      readDelivered(mail.apiUrl, to, transport.resolvedSends.get(to.toLowerCase()) ?? 0),
  });

  runMailTransportConformance(harness);

  it('is named smtp and sends from the shared From address, which MailHog records verbatim', async () => {
    expect(transport.name).toBe('smtp');
    const to = `from-check-${randomUUID()}@example.test`;
    await transport.send(to, { subject: 'From check', text: 'text', html: '<p>html</p>' });
    await readDelivered(mail.apiUrl, to, 1);
    const [raw] = await rawMessagesFor(mail.apiUrl, to);
    expect(raw).toBeDefined();
    expect(raw.Content.Headers.From?.[0]).toBe(transport.from);
  });
});
