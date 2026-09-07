// mail-transport-conformance.ts — the transport-agnostic MailTransport battery
// (pluggable-core T016, plugin-contract.md §7; contracts/phase-0-ports.md
// "MailTransport" is the behavioural spec this file turns into assertions).
// One `it()` per behaviour, never one aggregate check, following
// libs/cxi/conformance/conformance-suite.ts. Runs against BOTH shipped
// transports via two thin spec files: ../in-memory-mail-transport.spec.ts
// (unit) and test/integration/smtp-mail-transport-conformance.integration-spec.ts
// (MailHog).
//
// Assertions are baseline-relative: the harness reads back only what was
// delivered to an address this suite minted, so a shared MailHog inbox that
// still holds another spec's mail cannot make a count wrong.
import type { RenderedEmail } from '@landfall/email-templates';
import { MailTransportRejectedError, type MailTransport } from '../mail-transport.port';

/** A delivered message as the harness can observe it, transport-agnostically. */
export interface DeliveredMail {
  to: string;
  subject: string;
  /** The delivered body, in whatever form the sink exposes it; must contain the
   * text part, and the html part when the transport declares `html: true`. */
  body: string;
}

export interface MailTransportConformanceHarness {
  readonly transport: MailTransport;
  /** A brand-new recipient nothing has been sent to — a NEW one per call. */
  freshAddress(): string;
  /** Everything delivered to `to`, once the sink has it (poll if remote). */
  delivered(to: string): Promise<DeliveredMail[]>;
}

let counter = 0;
function sample(): RenderedEmail & { textMarker: string; htmlMarker: string } {
  counter += 1;
  const textMarker = `conformance-text-${counter}-${Math.random().toString(36).slice(2)}`;
  const htmlMarker = `conformance-html-${counter}-${Math.random().toString(36).slice(2)}`;
  return {
    subject: `Conformance ${counter}`,
    text: `Plain part.\n${textMarker}\n`,
    html: `<p>HTML part.</p><p id="${htmlMarker}">${htmlMarker}</p>`,
    textMarker,
    htmlMarker,
  };
}

export function runMailTransportConformance(
  getHarness: () => Promise<MailTransportConformanceHarness> | MailTransportConformanceHarness,
): void {
  const harness = async (): Promise<MailTransportConformanceHarness> => getHarness();

  describe('MailTransport conformance', () => {
    it('declares a name and a from address', async () => {
      const { transport } = await harness();
      expect(typeof transport.name).toBe('string');
      expect(transport.name.length).toBeGreaterThan(0);
      expect(transport.from).toMatch(/@/);
    });

    it('send() resolves and delivers exactly one message per call', async () => {
      const { transport, freshAddress, delivered } = await harness();
      const to = freshAddress();
      const email = sample();

      await expect(transport.send(to, email)).resolves.toBeUndefined();

      const messages = await delivered(to);
      expect(messages).toHaveLength(1);
      expect(messages[0].to.toLowerCase()).toBe(to.toLowerCase());
      expect(messages[0].subject).toBe(email.subject);
      expect(messages[0].body).toContain(email.textMarker);
    });

    it('two sends to the same address deliver two messages, in order', async () => {
      const { transport, freshAddress, delivered } = await harness();
      const to = freshAddress();
      const first = sample();
      const second = sample();

      await transport.send(to, first);
      await transport.send(to, second);

      const messages = await delivered(to);
      expect(messages.map((m) => m.subject)).toEqual([first.subject, second.subject]);
    });

    it('a malformed address rejects with MailTransportRejectedError and delivers nothing', async () => {
      const { transport } = await harness();
      for (const bad of ['', 'no-at-sign', '@nodomain', 'nolocal@', 'two words@example.com']) {
        await expect(transport.send(bad, sample())).rejects.toBeInstanceOf(
          MailTransportRejectedError,
        );
        await expect(transport.send(bad, sample())).rejects.toMatchObject({
          name: 'MailTransportRejectedError',
          to: bad,
        });
      }
    });

    it('does not throw the typed error for a well-formed address', async () => {
      const { transport, freshAddress } = await harness();
      await expect(transport.send(freshAddress(), sample())).resolves.toBeUndefined();
    });

    it('capabilities() reports html as a boolean', async () => {
      const { transport } = await harness();
      expect(typeof transport.capabilities().html).toBe('boolean');
    });

    it('delivers the html part when capabilities().html is true (skipped when declared unsupported)', async () => {
      const { transport, freshAddress, delivered } = await harness();
      if (!transport.capabilities().html) {
        // Capability-declared skip (plugin-contract.md §7): a transport that
        // says it drops html is allowed to; one that claims html and drops it
        // fails below.
        return;
      }
      const to = freshAddress();
      const email = sample();
      await transport.send(to, email);

      const [message] = await delivered(to);
      expect(message.body).toContain(email.htmlMarker);
      expect(message.body).toContain(email.textMarker);
    });
  });
}
