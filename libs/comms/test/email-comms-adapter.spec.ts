// email-comms-adapter.spec.ts (epic #197, notification channel breadth) —
// EmailCommsAdapter over a fake, tenant-agnostic send port, mirroring
// teams-telegram-adapters.spec.ts's structure. Three things must hold:
//   1. a send only ever happens through `canSend` — an unapproved message
//      never reaches the port;
//   2. address parsing/validation never throws, always a recorded failure;
//   3. a REAL delivery failure (the port rejecting, exactly like MailTransport
//      does on a malformed/refused recipient) is recorded as a failure, never
//      swallowed into a false-positive success (senior design review Finding
//      M2 — this is the regression test proving MailTransport, not
//      MailerService, is what makes comms.message.failed reachable at all).
import {
  approvedEvent,
  canSend,
  draftedEvent,
  EmailCommsAdapter,
  reduceMessage,
  type CommsAdapter,
  type CommsEvent,
  type EmailSendPort,
} from '../src';
import type { RenderedEmail } from '@landfall/email-templates';

const ctx = { tenantId: 'tenant-a', incidentId: 'inc-1', sentBy: 'u1' };

function fakePort(): EmailSendPort & { calls: Array<{ to: string; email: RenderedEmail }> } {
  const calls: Array<{ to: string; email: RenderedEmail }> = [];
  const port = (async (to: string, email: RenderedEmail) => {
    calls.push({ to, email });
    return { ok: true };
  }) as EmailSendPort & { calls: typeof calls };
  port.calls = calls;
  return port;
}

/** Drive a message through the SAME gate `CommsService.send` applies. */
async function gatedSend(adapter: CommsAdapter, events: CommsEvent[], messageId: string) {
  const m = reduceMessage(messageId, events);
  const decision = canSend(m, adapter !== undefined);
  if (!decision.ok) return { sent: false as const, reason: decision.reason };
  const result = await adapter.send({ channel: m!.channel, body: m!.body, ...(m!.actions ? { actions: m!.actions } : {}) }, ctx);
  return { sent: true as const, result };
}

describe('EmailCommsAdapter', () => {
  it('declares its kind and supports only its own targets', () => {
    const adapter = new EmailCommsAdapter(fakePort());
    expect(adapter.channelKinds()).toEqual(['email']);
    expect(adapter.supports('email:dana@acme.example')).toBe(true);
    expect(adapter.supports('email')).toBe(true);
    expect(adapter.supports('U0SLACK1')).toBe(false);
    expect(adapter.supports('teams:incidents')).toBe(false);
    expect(adapter.supports('buzz:abc')).toBe(false);
  });

  it('an unapproved message never reaches the port (the gate is canSend)', async () => {
    const port = fakePort();
    const adapter = new EmailCommsAdapter(port);
    const drafted = draftedEvent('msg-1', 'email:dana@acme.example', 'You are on-call.', 'page', 't0');
    const out = await gatedSend(adapter, [{ type: drafted.type, payload: drafted.payload }], 'msg-1');
    expect(out).toEqual({ sent: false, reason: 'not-approved' });
    expect(port.calls).toHaveLength(0);
  });

  it('an approved message renders the template and sends through the port exactly once', async () => {
    const port = fakePort();
    const adapter = new EmailCommsAdapter(port);
    const drafted = draftedEvent('msg-1', 'email:dana@acme.example', 'You are on-call (primary) and have been paged.', 'page', 't0', [
      { id: 'ack', label: 'Acknowledge', value: 'PUSER1' },
    ]);
    const approved = approvedEvent('msg-1', String(drafted.payload.version), 'human-1', 't1');
    const out = await gatedSend(adapter, [drafted, approved].map((e) => ({ type: e.type, payload: e.payload })), 'msg-1');

    expect(out.sent).toBe(true);
    expect(out.result).toEqual({ ok: true, simulated: false, output: 'sent' });
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0].to).toBe('dana@acme.example');
    // The rendered body carries the original message body...
    expect(port.calls[0].email.text).toContain('You are on-call (primary) and have been paged.');
    // ...and the affordance, rendered as text (no button primitive for email),
    // exactly as Teams/Telegram already do via renderActionsAsText.
    expect(port.calls[0].email.text).toContain('Acknowledge');
    expect(port.calls[0].email.subject.length).toBeGreaterThan(0);
    expect(port.calls[0].email.html.length).toBeGreaterThan(0);
  });

  it('an email: channel with no address is a recorded failure, port never called', async () => {
    const port = fakePort();
    const adapter = new EmailCommsAdapter(port);
    const r = await adapter.send({ channel: 'email:', body: 'x' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'email address required' });
    expect(port.calls).toHaveLength(0);
  });

  it('a bare "email" channel with no address at all is a recorded failure, port never called', async () => {
    const port = fakePort();
    const adapter = new EmailCommsAdapter(port);
    const r = await adapter.send({ channel: 'email', body: 'x' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'email address required' });
    expect(port.calls).toHaveLength(0);
  });

  it('a malformed address is a recorded failure, port never called', async () => {
    const port = fakePort();
    const adapter = new EmailCommsAdapter(port);
    const r = await adapter.send({ channel: 'email:not-an-address', body: 'x' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'malformed email address' });
    expect(port.calls).toHaveLength(0);
  });

  it('M2 regression: a genuine send-port rejection (a real MailTransportRejectedError/transport failure) is recorded as a failure, never swallowed as a false-positive success', async () => {
    const port: EmailSendPort = async () => {
      throw new Error('smtp relay refused the message');
    };
    const adapter = new EmailCommsAdapter(port);
    const r = await adapter.send({ channel: 'email:dana@acme.example', body: 'x' }, ctx);
    expect(r.ok).toBe(false);
    expect(r.simulated).toBe(false);
    expect(r.error).toMatch(/smtp relay refused the message/);
  });

  it('the port resolving { ok: false, error } is returned verbatim, never swallowed', async () => {
    const port: EmailSendPort = async () => ({ ok: false, error: 'mailbox does not exist' });
    const adapter = new EmailCommsAdapter(port);
    const r = await adapter.send({ channel: 'email:dana@acme.example', body: 'x' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'mailbox does not exist' });
  });
});
