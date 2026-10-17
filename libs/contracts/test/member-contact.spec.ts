// member-contact.spec.ts — on-call contact details validation
// (specs/20261017-oncall-contact-details, FR-001, plan.md S6/S7).
import { MemberContactPutSchema, isValidContactPhone, normalizeContactPhone } from '../src';

const base = { timeZone: 'Europe/London', order: ['slack', 'email'] };

/** Every message a failed parse produced, joined, so a test can assert that no
 * part of the rejected input came back. */
function messagesOf(input: unknown): string {
  const r = MemberContactPutSchema.safeParse(input);
  expect(r.success).toBe(false);
  return r.success ? '' : JSON.stringify(r.error.issues.map((i) => ({ path: i.path, message: i.message })));
}

describe('MemberContactPutSchema', () => {
  it('accepts a full body and stores the phone in E.164', () => {
    const r = MemberContactPutSchema.parse({ ...base, phone: '+44 20 7946 0958', secondEmail: ' Dana@Example.COM ', order: ['phone', 'email', 'slack'] });
    expect(r).toEqual({ timeZone: 'Europe/London', order: ['phone', 'email', 'slack'], phone: '+442079460958', secondEmail: 'dana@example.com' });
  });

  it('normalises different spellings of the same number to one form', () => {
    expect(normalizeContactPhone('+1 (415) 555-2671')).toBe('+14155552671');
    expect(normalizeContactPhone('+1-415-555-2671')).toBe('+14155552671');
  });

  it('accepts no phone and no second email, and null clears them', () => {
    expect(MemberContactPutSchema.parse(base)).toEqual(base);
    expect(MemberContactPutSchema.parse({ ...base, phone: null, secondEmail: null })).toEqual({ ...base, phone: null, secondEmail: null });
  });

  it('requires a leading + and a number valid for its numbering plan', () => {
    expect(isValidContactPhone('020 7946 0958')).toBe(false);
    expect(isValidContactPhone('+1 555')).toBe(false);
    expect(isValidContactPhone('+999 1234567')).toBe(false);
    expect(isValidContactPhone('not a number')).toBe(false);
    expect(isValidContactPhone('+14155552671')).toBe(true);
  });

  it('rejects an unknown time zone, a duplicate or empty order, and an unknown method', () => {
    expect(MemberContactPutSchema.safeParse({ ...base, timeZone: 'Mars/Olympus' }).success).toBe(false);
    expect(MemberContactPutSchema.safeParse({ ...base, order: [] }).success).toBe(false);
    expect(MemberContactPutSchema.safeParse({ ...base, order: ['slack', 'slack'] }).success).toBe(false);
    expect(MemberContactPutSchema.safeParse({ ...base, order: ['pager'] }).success).toBe(false);
    expect(MemberContactPutSchema.safeParse({ ...base, secondEmail: 'nope' }).success).toBe(false);
    expect(MemberContactPutSchema.safeParse({ ...base, extra: true }).success).toBe(false);
    expect(MemberContactPutSchema.safeParse({ order: ['email'] }).success).toBe(false);
  });

  it('never repeats the rejected input in its messages (S7)', () => {
    const phone = '+1 415 999 99';
    expect(messagesOf({ ...base, phone })).not.toContain('415');
    expect(messagesOf({ ...base, timeZone: 'Secret/ZoneName' })).not.toContain('Secret');
    expect(messagesOf({ ...base, order: ['carrierpigeon'] })).not.toContain('carrierpigeon');
    expect(messagesOf({ ...base, secondEmail: 'leaky-value' })).not.toContain('leaky');
    expect(messagesOf({ ...base, phone: 12345678 })).not.toContain('12345678');
  });
});
