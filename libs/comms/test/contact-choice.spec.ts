// contact-choice.spec.ts — a page's contactChoice reaches the message the
// comms API returns (specs/20261017-oncall-contact-details, plan.md M4), so the
// room can say "phone not yet supported, sent by email". Kinds only.
import { COMMS_EVENT_TYPES, draftedEvent, reduceMessage, type CommsEvent } from '../src';

function drafted(extra: Record<string, unknown>): CommsEvent[] {
  const ev = draftedEvent('m1', 'email:dana@acme.example', 'page body', 'page', '2026-10-17T10:00:00.000Z', []);
  return [{ type: ev.type, payload: { ...ev.payload, ...extra } }];
}

describe('reduceMessage: contactChoice', () => {
  it('passes the recorded choice through', () => {
    const m = reduceMessage('m1', drafted({ contactChoice: { preferred: 'phone', used: 'email', note: 'phone-unsupported' } }));
    expect(m?.contactChoice).toEqual({ preferred: 'phone', used: 'email', note: 'phone-unsupported' });
  });

  it('a page without one has none', () => {
    expect(reduceMessage('m1', drafted({}))).not.toHaveProperty('contactChoice');
  });

  it('keeps kinds only: unknown kinds drop the choice, extra fields are not copied', () => {
    expect(reduceMessage('m1', drafted({ contactChoice: { preferred: '+14155552671', used: 'email' } }))).not.toHaveProperty('contactChoice');
    expect(reduceMessage('m1', drafted({ contactChoice: { preferred: 'email', used: 'email', phone: '+14155552671', note: 'x' } }))?.contactChoice).toEqual({
      preferred: 'email',
      used: 'email',
    });
  });

  it('survives approval and send', () => {
    const events: CommsEvent[] = [
      ...drafted({ contactChoice: { preferred: 'slack', used: 'slack' } }),
      { type: COMMS_EVENT_TYPES.approved, actorType: 'human', payload: { messageId: 'm1', version: reduceMessage('m1', drafted({}))!.version, approvedBy: 'u' } },
      { type: COMMS_EVENT_TYPES.sent, payload: { messageId: 'm1', version: 'v', simulated: true, sentBy: 'u' } },
    ];
    const m = reduceMessage('m1', events);
    expect(m).toMatchObject({ status: 'sent', contactChoice: { preferred: 'slack', used: 'slack' } });
  });
});
