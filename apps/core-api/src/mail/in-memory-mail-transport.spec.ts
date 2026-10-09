// in-memory-mail-transport.spec.ts — runs the shared MailTransport conformance
// battery (./conformance/mail-transport-conformance.ts) against
// InMemoryMailTransport, plus the fake's own guarantees (pluggable-core T016).
import { randomUUID } from 'node:crypto';
import { InMemoryMailTransport } from './in-memory-mail-transport';
import {
  runMailTransportConformance,
  type MailTransportConformanceHarness,
} from './conformance/mail-transport-conformance';
import { MailTransportRejectedError } from './mail-transport.port';
import { resolveMailTransport } from './resolve-mail-transport';
import { SmtpMailTransport } from './smtp-mail-transport';
import type { AppConfigService } from '@landfall/config';

const transport = new InMemoryMailTransport('test');

const harness: MailTransportConformanceHarness = {
  transport,
  freshAddress: () => `conformance-${randomUUID()}@example.test`,
  delivered: async (to) =>
    transport.sentTo(to).map((m) => ({
      to: m.to,
      subject: m.email.subject,
      body: `${m.email.text}\n${m.email.html}`,
    })),
};

runMailTransportConformance(() => harness);

describe('InMemoryMailTransport-specific behavior', () => {
  it('refuses to construct with NODE_ENV=production (plugin-contract.md §5)', () => {
    expect(() => new InMemoryMailTransport('production')).toThrow(
      /InMemoryMailTransport must never be used in production/,
    );
  });

  it('constructs under any other NODE_ENV, including unset', () => {
    expect(() => new InMemoryMailTransport(undefined)).not.toThrow();
    expect(() => new InMemoryMailTransport('development')).not.toThrow();
  });

  it('records exactly one entry per send, with the email copied not aliased', async () => {
    const fresh = new InMemoryMailTransport('test');
    const email = { subject: 's', text: 't', html: '<p>h</p>' };
    await fresh.send('a@example.test', email);
    email.subject = 'mutated after send';
    expect(fresh.sent).toHaveLength(1);
    expect(fresh.sent[0]).toEqual({
      to: 'a@example.test',
      email: { subject: 's', text: 't', html: '<p>h</p>' },
    });
  });

  it('records nothing for a rejected send', async () => {
    const fresh = new InMemoryMailTransport('test');
    await expect(
      fresh.send('not-an-address', { subject: 's', text: 't', html: 'h' }),
    ).rejects.toBeInstanceOf(MailTransportRejectedError);
    expect(fresh.sent).toHaveLength(0);
  });

  it('is named memory and carries the shared From address', () => {
    expect(transport.name).toBe('memory');
    expect(transport.from).toBe('Landfall <no-reply@landfall.app>');
  });
});

describe('resolveMailTransport (MAIL_TRANSPORT selector)', () => {
  function configWith(mailTransport: string): AppConfigService {
    return {
      mailTransport,
      smtp: { host: 'localhost', port: 1025, user: '', password: '' },
    } as unknown as AppConfigService;
  }

  it("binds SmtpMailTransport for 'smtp' (today's behaviour, the default)", () => {
    expect(resolveMailTransport(configWith('smtp'))).toBeInstanceOf(SmtpMailTransport);
  });

  it("binds InMemoryMailTransport for 'memory'", () => {
    expect(resolveMailTransport(configWith('memory'))).toBeInstanceOf(InMemoryMailTransport);
  });

  it('fails closed on an unknown value, naming the variable and the accepted values', () => {
    expect(() => resolveMailTransport(configWith('sendgrid'))).toThrow(
      /MAIL_TRANSPORT="sendgrid".*accepted values: smtp, memory/,
    );
  });
});
