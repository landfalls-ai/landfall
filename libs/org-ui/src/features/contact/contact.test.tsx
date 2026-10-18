// contact.test.tsx — specs/20261017-oncall-contact-details (T009 to T014).
// No jsdom: views are pure and rendered to a string. API modules and the host
// are mocked so no request is made and no value leaves the test.
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../../host', () => ({
  href: { me: (slug: string, tab?: string) => `/me/${slug}${tab ? `?tab=${tab}` : ''}` },
  handleLinkClick: jest.fn(),
}));

import type { ContactStatusItem, MyContact } from '../../api/contact';
import { fieldErrorsFromIssues } from '../../api/contact';
import { ContactForm } from './ContactForm';
import { ContactBanner, REMINDER_TEXT } from './ContactPrompt';
import { ContactBadge } from './ContactBadge';
import { LayersEditor } from '../oncall/LayersEditor';
import { PolicyEditor } from '../oncall/PoliciesPanel';
import { CommsLedger } from '../../pages/CommsPage';
import {
  CONTACT_QUESTION,
  METHOD_LABEL,
  NO_CONTACT_BADGE,
  PHONE_FIRST_BADGE,
  PRIVACY_LINE,
  SECOND_EMAIL_NOTE,
  badgeFor,
  contactChoiceNote,
  draftErrors,
  draftFieldErrors,
  PHONE_FIELD_MESSAGE,
  draftFrom,
  orderSentence,
  phoneFirstWithoutNumber,
  statusByUser,
  toInput,
} from './model';
import {
  contactReminderAllowedOnRoute,
  dismissContactReminder,
  isContactReminderDismissed,
  resetContactReminderDismissals,
  shouldRemind,
} from './useContactPrompt';

const noop = (): void => undefined;
const esc = (t: string): string => t.replace(/'/g, '&#x27;');
const ZONES = ['UTC', 'Europe/Paris'];
const MY = (over: Partial<MyContact>): MyContact => ({ configured: false, skipped: false, phone: null, timeZone: null, order: [], secondEmail: null, updatedAt: null, ...over });

describe('contact model', () => {
  it('builds a draft from saved details and from nothing', () => {
    expect(draftFrom(null, 'Europe/Paris')).toEqual({ phone: '', timeZone: 'Europe/Paris', order: ['slack', 'email', 'phone'], secondEmail: '' });
    expect(draftFrom({ phone: '+14155550100', timeZone: 'UTC', order: ['phone', 'email'], secondEmail: 'a@b.co' }, 'x')).toEqual({
      phone: '+14155550100',
      timeZone: 'UTC',
      order: ['phone', 'email'],
      secondEmail: 'a@b.co',
    });
  });

  it('turns empty fields into explicit clears', () => {
    expect(toInput({ phone: ' ', timeZone: 'UTC', order: ['email'], secondEmail: '' })).toEqual({ phone: null, timeZone: 'UTC', order: ['email'], secondEmail: null });
    expect(toInput({ phone: ' +1 415 555 0100 ', timeZone: ' UTC ', order: ['phone'], secondEmail: 'a@b.co' })).toEqual({
      phone: '+1 415 555 0100',
      timeZone: 'UTC',
      order: ['phone'],
      secondEmail: 'a@b.co',
    });
  });

  it('asks for a leading + and never repeats what was typed', () => {
    const bad = draftErrors({ phone: '0415551234', timeZone: 'UTC', order: ['email'], secondEmail: 'nope' });
    expect(bad).toHaveLength(2);
    expect(bad.join(' ')).not.toContain('0415551234');
    expect(bad.join(' ')).not.toContain('nope');
    expect(draftErrors({ phone: '+1 (415) 555-0100', timeZone: 'UTC', order: ['email'], secondEmail: '' })).toEqual([]);
    expect(draftErrors({ phone: '', timeZone: 'UTC', order: ['email'], secondEmail: '' })).toEqual([]);
    expect(draftErrors({ phone: '', timeZone: '', order: [], secondEmail: '' })).toHaveLength(2);
  });

  it('notices phone first with no number', () => {
    expect(phoneFirstWithoutNumber({ phone: '', timeZone: '', order: ['phone', 'email'], secondEmail: '' })).toBe(true);
    expect(phoneFirstWithoutNumber({ phone: '+14155550100', timeZone: '', order: ['phone'], secondEmail: '' })).toBe(false);
    expect(orderSentence(['phone', 'slack'])).toBe('Phone, then Slack message');
  });

  it('maps a status to a badge, and shows nothing when unknown', () => {
    expect(badgeFor(undefined)).toBeNull();
    expect(badgeFor({ state: 'none', phoneFirstNoPhone: false })).toBe(NO_CONTACT_BADGE);
    expect(badgeFor({ state: 'skipped', phoneFirstNoPhone: false })).toBe(NO_CONTACT_BADGE);
    expect(badgeFor({ state: 'configured', phoneFirstNoPhone: true })).toBe(PHONE_FIRST_BADGE);
    expect(badgeFor({ state: 'configured', phoneFirstNoPhone: false })).toBeNull();
    expect(statusByUser([{ userId: 'u1', state: 'none', phoneFirstNoPhone: false }]).get('u1')?.state).toBe('none');
  });

  it('describes the contact choice in kinds only', () => {
    expect(contactChoiceNote(undefined)).toBeNull();
    expect(contactChoiceNote({ preferred: 'phone', used: 'email', note: 'phone-unsupported' })).toBe(
      'Phone was their first choice but is not supported yet, so this went by email.',
    );
    expect(contactChoiceNote({ preferred: 'email', used: 'email' })).toBe('Sent by email, their first choice.');
    expect(contactChoiceNote({ preferred: 'email', used: 'slack' })).toContain('first method they could be reached on');
  });
});

describe('<ContactForm>', () => {
  const draft = draftFrom(null, 'UTC');
  const html = renderToStaticMarkup(<ContactForm draft={draft} zones={ZONES} onChange={noop} />);

  it('says what it is for and who can see the number', () => {
    expect(html).toContain(esc(CONTACT_QUESTION));
    expect(html).toContain(esc(PRIVACY_LINE));
    expect(html).toContain(SECOND_EMAIL_NOTE);
    expect(html).toContain('recorded as the destination');
    expect(html).not.toContain('—');
  });

  it('has a phone hint, a zone select and an ordered list with up and down controls', () => {
    expect(html).toContain('placeholder="+1 415 555 0100"');
    expect(html).toContain('<select');
    expect(html).toContain('aria-label="Contact order"');
    expect(html).toContain('Move Slack message later');
    // The first item cannot move up and the last cannot move down.
    expect(html).toMatch(/aria-label="Move Slack message earlier"[^>]*disabled/);
    expect(html).toMatch(/aria-label="Move Phone later"[^>]*disabled/);
  });

  it('warns when phone is first with no number, and keeps a saved zone that is not in the list', () => {
    const out = renderToStaticMarkup(<ContactForm draft={{ ...draft, order: ['phone', 'email', 'slack'], timeZone: 'Asia/Tokyo' }} zones={ZONES} onChange={noop} />);
    expect(out).toContain('Phone is first, but no number is entered yet.');
    expect(out).toContain('<option value="Asia/Tokyo" selected="">Asia/Tokyo</option>');
  });

  it('shows validation and save problems as alerts', () => {
    const out = renderToStaticMarkup(<ContactForm draft={{ ...draft, phone: '12345' }} zones={ZONES} onChange={noop} notice="Could not save your contact details." />);
    expect(out).toContain('data-testid="contact-error-phone"');
    expect(out).toContain('Enter a mobile number with its country code');
    expect(out).toContain('Could not save your contact details.');
  });
});

describe('reminder banner', () => {
  afterEach(() => resetContactReminderDismissals());

  it('links to the Contact tab and offers Not now', () => {
    const html = renderToStaticMarkup(<ContactBanner slug="acme" onDismiss={noop} />);
    expect(html).toContain(esc(REMINDER_TEXT));
    expect(html).toContain('href="/me/acme?tab=contact"');
    expect(html).toContain('Not now');
    // One compact line: the small ds primary link, not the legacy big pill with its top margin.
    expect(html).toMatch(/<a class="ds-btn ds-btn--primary ds-btn--sm" href="\/me\/acme\?tab=contact">Add contact details<\/a>/);
    expect(html).not.toContain('class="button"');
    expect(html).toContain('role="status"');
  });

  it('shows only for a member with nothing saved and no skip, until dismissed this session', () => {
    expect(shouldRemind(undefined, false)).toBe(false);
    expect(shouldRemind(MY({}), false)).toBe(true);
    expect(shouldRemind(MY({ configured: true, order: ['email'] }), false)).toBe(false);
    expect(shouldRemind(MY({ skipped: true }), false)).toBe(false);
    expect(shouldRemind(MY({}), true)).toBe(false);
  });

  it('keeps dismissal per organization and only for the session', () => {
    expect(isContactReminderDismissed('acme')).toBe(false);
    dismissContactReminder('acme');
    expect(isContactReminderDismissed('acme')).toBe(true);
    expect(isContactReminderDismissed('other')).toBe(false);
    resetContactReminderDismissals();
    expect(isContactReminderDismissed('acme')).toBe(false);
  });
});

describe('on-call warnings (admin)', () => {
  const members = [
    { userId: 'u1', displayName: 'Ada Lovelace' },
    { userId: 'u2', displayName: 'Grace Hopper' },
    { userId: 'u3', displayName: 'Alan Turing' },
  ] as never;
  const status = new Map<string, ContactStatusItem>([
    ['u1', { userId: 'u1', state: 'none', phoneFirstNoPhone: false }],
    ['u2', { userId: 'u2', state: 'configured', phoneFirstNoPhone: true }],
    ['u3', { userId: 'u3', state: 'configured', phoneFirstNoPhone: false }],
  ]);
  const layer = {
    id: 'l1',
    name: 'Primary',
    startsAtLocal: '2026-10-01T09:00',
    endsAtLocal: null,
    shift: { kind: 'daily' as const },
    handoffTime: '09:00',
    memberUserIds: ['u1', 'u2', 'u3'],
    restrictions: [],
  };

  it('badges people in the layer editor by name, with no raw ids', () => {
    const html = renderToStaticMarkup(<LayersEditor layers={[layer]} zone="UTC" members={members} onChange={noop} onSave={noop} contactStatus={status} />);
    expect(html).toContain(NO_CONTACT_BADGE);
    expect(html).toContain(PHONE_FIRST_BADGE);
    expect((html.match(/data-testid="contact-badge"/g) ?? []).length).toBe(2);
    expect(html).not.toContain('Show details');
  });

  it('adds no badge and no request for a non-admin (no status passed)', () => {
    const html = renderToStaticMarkup(<LayersEditor layers={[layer]} zone="UTC" members={members} onChange={noop} onSave={noop} />);
    expect(html).not.toContain('contact-badge');
  });

  it('badges people targeted by a policy step, not schedules', () => {
    const html = renderToStaticMarkup(
      <PolicyEditor
        policy={{ name: 'Default', repeat: 0, steps: [{ waitMinutes: 5, targets: [{ kind: 'user', id: 'u1' }, { kind: 'schedule', id: 's1' }] }] }}
        schedules={[{ id: 's1', name: 'Platform', timeZone: 'UTC', now: null, next: null, gapNow: false }]}
        members={members}
        onChange={noop}
        onSave={noop}
        onCancel={noop}
        contactStatus={status}
      />,
    );
    expect((html.match(/data-testid="contact-badge"/g) ?? []).length).toBe(1);
    expect(html).toContain(NO_CONTACT_BADGE);
  });

  it('renders nothing for a configured person', () => {
    expect(renderToStaticMarkup(<ContactBadge item={status.get('u3')} />)).toBe('');
  });
});

describe('page draft record (contactChoice)', () => {
  const base = { messageId: 'm1', version: 'v1', channel: 'slack', body: 'Paged Ada', kind: 'page', status: 'drafted', approvedByHuman: false, sent: false };

  it('prints the note when phone was first and not supported', () => {
    const html = renderToStaticMarkup(
      <CommsLedger messages={[{ ...base, contactChoice: { preferred: 'phone', used: 'email', note: 'phone-unsupported' } }]} />,
    );
    expect(html).toContain('data-testid="contact-choice-note"');
    expect(html).toContain('Phone was their first choice but is not supported yet, so this went by email.');
  });

  it('prints nothing extra for a page without a choice', () => {
    expect(renderToStaticMarkup(<CommsLedger messages={[base]} />)).not.toContain('contact-choice-note');
  });
});

describe('phone validation parity with the server', () => {
  const d = (phone: string) => ({ phone, timeZone: 'UTC', order: ['email' as const], secondEmail: '' });

  it('rejects a UK number the server rejects, with the field message', () => {
    expect(draftFieldErrors(d('+44 7700 900123')).phone).toBe(PHONE_FIELD_MESSAGE);
    const html = renderToStaticMarkup(<ContactForm draft={draftFrom({ phone: '+44 7700 900123', timeZone: 'UTC', order: ['email'], secondEmail: null }, 'UTC')} zones={ZONES} onChange={noop} />);
    expect(html).toContain('data-testid="contact-error-phone"');
    expect(html).not.toContain('Validation failed');
  });

  it('accepts a valid UK mobile and a number without a leading +  is refused', () => {
    expect(draftFieldErrors(d('+44 7911 123456')).phone).toBeUndefined();
    expect(draftFieldErrors(d('07911 123456')).phone).toBe(PHONE_FIELD_MESSAGE);
    expect(draftFieldErrors(d('')).phone).toBeUndefined();
  });
});

describe('server issues next to their fields', () => {
  it('maps issues by the first path segment and ignores the rest', () => {
    expect(
      fieldErrorsFromIssues([
        { path: 'phone', message: 'enter a mobile number with its country code, starting with +' },
        { path: 'order.0', message: 'expected slack, email or phone' },
        { path: '(root)', message: 'x' },
        { path: 'phone', message: 'second phone issue' },
        { path: 'secondEmail', message: 'enter a valid email address' },
      ]),
    ).toEqual({
      phone: 'enter a mobile number with its country code, starting with +',
      order: 'expected slack, email or phone',
      secondEmail: 'enter a valid email address',
    });
    expect(fieldErrorsFromIssues(undefined)).toEqual({});
  });

  it('shows a server message under its field and no generic text', () => {
    const html = renderToStaticMarkup(
      <ContactForm draft={draftFrom({ phone: '+14155550100', timeZone: 'UTC', order: ['email'], secondEmail: null }, 'UTC')} zones={ZONES} onChange={noop} serverErrors={{ timeZone: 'unknown time zone' }} />,
    );
    expect(html).toContain('data-testid="contact-error-timeZone"');
    expect(html).toContain('unknown time zone');
    expect(html).not.toContain('Validation failed');
  });
});

// specs/20261018-ui-overhaul T078: a new member on the invitation page is shown the
// defaults as one line and can open "Change order"; Your settings keeps the list.
describe('<ContactForm collapseOrder>', () => {
  const draft = draftFrom(null, 'UTC');

  it('shows the order as one line behind a "Change order" disclosure, collapsed, with the controls inside it', () => {
    const html = renderToStaticMarkup(<ContactForm draft={draft} zones={ZONES} onChange={noop} collapseOrder />);
    expect(html).toContain('<details class="ct-order-more">');
    expect(html).not.toMatch(/<details class="ct-order-more"[^>]*\sopen/);
    expect(html).toContain('Change order');
    expect(html).toContain(METHOD_LABEL[draft.order[0]] + ', then ' + METHOD_LABEL[draft.order[1]]);
    // the controls are still there for whoever opens it
    expect(html.indexOf('Change order')).toBeLessThan(html.indexOf('aria-label="Contact order"'));
    expect(html).toContain('aria-label="Contact order"');
    // what must stay in view stays outside the disclosure
    expect(html.indexOf('</details>')).toBeLessThan(html.indexOf('Calls and texts are not sent yet'));
  });

  it('leaves the list open for Your settings (the default)', () => {
    const html = renderToStaticMarkup(<ContactForm draft={draft} zones={ZONES} onChange={noop} />);
    expect(html).not.toContain('ct-order-more');
    expect(html).not.toContain('Change order');
    expect(html).toContain('aria-label="Contact order"');
  });
});

describe('layout hooks', () => {
  it('lays the layer people out on one grid and the order buttons as buttons', () => {
    const form = renderToStaticMarkup(<ContactForm draft={draftFrom(null, 'UTC')} zones={ZONES} onChange={noop} />);
    expect(form).toContain('ds-btn--outline');
    expect(form).not.toMatch(/ct-order-item[^]*ds-btn--ghost/);
  });
});

describe('reminder dismissal storage and route gating', () => {
  const fake = (): { store: Map<string, string> } & Parameters<typeof dismissContactReminder>[1] => {
    const store = new Map<string, string>();
    return {
      store,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
  };
  afterEach(() => resetContactReminderDismissals(null));

  it('persists the dismissal in storage per organization', () => {
    const st = fake();
    dismissContactReminder('acme', st);
    expect(st.store.size).toBe(1);
    // a reload empties memory but not the session storage
    resetContactReminderDismissals(null);
    expect(isContactReminderDismissed('acme', st)).toBe(true);
    expect(isContactReminderDismissed('other', st)).toBe(false);
  });

  it('a new session (empty storage) shows the reminder again', () => {
    expect(isContactReminderDismissed('acme', fake())).toBe(false);
  });

  it('falls back to memory when storage throws', () => {
    const bad = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(isContactReminderDismissed('acme', bad)).toBe(false);
    dismissContactReminder('acme', bad);
    expect(isContactReminderDismissed('acme', bad)).toBe(true);
    resetContactReminderDismissals(bad);
  });

  it('never shows over a live room', () => {
    for (const k of ['warroom', 'context', 'postmortem', 'comms', 'status', 'incident']) expect(contactReminderAllowedOnRoute(k)).toBe(false);
    for (const k of ['org', 'integrations', 'security', 'me', 'home']) expect(contactReminderAllowedOnRoute(k)).toBe(true);
  });
});
