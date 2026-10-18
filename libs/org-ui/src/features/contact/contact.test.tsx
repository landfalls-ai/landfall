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
import { CONTACT_ORDER_LABEL, ContactForm } from './ContactForm';
import { ContactStep } from './ContactStep';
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
  PHONE_FORMAT_HINT,
  PHONE_NOT_YET_NOTE,
  PRIVACY_LINE,
  SECOND_EMAIL_NOTE,
  badgeFor,
  contactChoiceNote,
  draftErrors,
  draftFieldErrors,
  draftsEqual,
  PHONE_FIELD_MESSAGE,
  draftFrom,
  methodItems,
  orderSentence,
  phoneFirstWithoutNumber,
  reorderMethods,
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

describe('contact order (specs/20261018-ui-overhaul, T070)', () => {
  it('lists the methods with their labels, in the draft order', () => {
    expect(methodItems(['email', 'phone', 'slack'])).toEqual([
      { id: 'email', label: 'Email' },
      { id: 'phone', label: 'Phone' },
      { id: 'slack', label: 'Slack message' },
    ]);
  });

  it('takes the order a drop reports, and nothing else', () => {
    expect(reorderMethods(['slack', 'email', 'phone'], ['phone', 'slack', 'email'])).toEqual(['phone', 'slack', 'email']);
    // A list of a different size, an unknown id or a repeat never adds or drops a method.
    expect(reorderMethods(['slack', 'email', 'phone'], ['phone', 'slack'])).toEqual(['slack', 'email', 'phone']);
    expect(reorderMethods(['slack', 'email', 'phone'], ['phone', 'slack', 'sms'])).toEqual(['slack', 'email', 'phone']);
    expect(reorderMethods(['slack', 'email', 'phone'], ['phone', 'phone', 'slack'])).toEqual(['slack', 'email', 'phone']);
    expect(reorderMethods(['email'], ['email'])).toEqual(['email']);
  });

  it('compares drafts by what they say, not by surrounding spaces', () => {
    const a = draftFrom({ phone: '+14155550100', timeZone: 'UTC', order: ['email', 'slack'], secondEmail: '' }, 'UTC');
    expect(draftsEqual(a, { ...a, phone: ' +14155550100 ' })).toBe(true);
    expect(draftsEqual(a, { ...a, order: ['slack', 'email'] })).toBe(false);
    expect(draftsEqual(a, { ...a, secondEmail: 'a@b.co' })).toBe(false);
    expect(draftsEqual(a, { ...a, timeZone: 'Europe/Paris' })).toBe(false);
  });
});

describe('<ContactForm>', () => {
  const draft = draftFrom(null, 'UTC');
  const html = renderToStaticMarkup(<ContactForm draft={draft} zones={ZONES} onChange={noop} />);
  const visibleText = (out: string): string => out.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

  it('does not state the purpose: the page or the step does, once', () => {
    expect(html).not.toContain(esc(CONTACT_QUESTION));
    expect(html).not.toContain('Used when you are on call');
    expect(html).not.toContain('—');
  });

  it('keeps the phone format visible and moves the explanations into info tips', () => {
    expect(html).toContain(PHONE_FORMAT_HINT);
    expect(html).toContain('aria-label="Who can see your number"');
    expect(html).toContain('aria-label="About the second email"');
    // An info tip's body is not in the markup until it is opened.
    expect(html).not.toContain(PRIVACY_LINE);
    expect(html).not.toContain(esc(SECOND_EMAIL_NOTE));
    // The tips themselves stay short and carry the wording the page used to show.
    expect(PRIVACY_LINE).toBe('Only you and admins see your number.');
    expect(SECOND_EMAIL_NOTE).toContain('recorded as the destination');
    expect(SECOND_EMAIL_NOTE.split(/\s+/).length).toBeLessThanOrEqual(40);
  });

  it('says once, as one notice line, that phone is not used yet', () => {
    expect(html).toContain(PHONE_NOT_YET_NOTE);
    expect(html.split(PHONE_NOT_YET_NOTE)).toHaveLength(2);
    expect(html).toMatch(/class="ds-notice ds-notice--info"[^>]*>[^]*Phone is saved but not used yet\. Pages go to the next method\./);
    expect(html).not.toContain('Calls and texts are not sent yet');
  });

  it('has no paragraph over 20 words and under 120 words of help in all', () => {
    const paragraphs = [...html.matchAll(/<p[^>]*>([^<]*)<\/p>/g)].map((m) => m[1]);
    for (const p of paragraphs) expect(p.trim().split(/\s+/).length).toBeLessThanOrEqual(20);
    expect(visibleText(html).split(' ').filter(Boolean).length).toBeLessThanOrEqual(120);
  });

  it('has a zone select and a sortable method list with a named grip per row and no Up or Down', () => {
    expect(html).toContain('placeholder="+1 415 555 0100"');
    expect(html).toContain('<select');
    expect(html).toContain('aria-label="Reach me by, in this order"');
    for (const m of ['Slack message', 'Email', 'Phone']) expect(html).toContain(`aria-label="Move ${m}"`);
    expect(html.match(/class="ds-sortable-grip"/g)).toHaveLength(3);
    expect(html).not.toContain('Move Slack message earlier');
    expect(html).not.toContain('Move Slack message later');
    expect(html).not.toContain('>Up<');
    expect(html).not.toContain('>Down<');
  });

  it('disables the grips while a save is in flight', () => {
    const out = renderToStaticMarkup(<ContactForm draft={draft} zones={ZONES} onChange={noop} disabled />);
    expect(out.match(/<button[^>]*class="ds-sortable-grip"[^>]*disabled/g)).toHaveLength(3);
  });

  it('warns when phone is first with no number, and keeps a saved zone that is not in the list', () => {
    const out = renderToStaticMarkup(<ContactForm draft={{ ...draft, order: ['phone', 'email', 'slack'], timeZone: 'Asia/Tokyo' }} zones={ZONES} onChange={noop} />);
    expect(out).toContain('Phone is first, but no number is entered yet.');
    expect(out).toContain('<option value="Asia/Tokyo" selected="">Asia/Tokyo</option>');
  });

  it('shows validation and save problems as alerts', () => {
    const out = renderToStaticMarkup(<ContactForm draft={{ ...draft, phone: '12345' }} zones={ZONES} onChange={noop} notice="Could not save your contact details." />);
    expect(out).toMatch(/role="alert"[^>]*>Enter a mobile number with its country code/);
    expect(out).toContain('aria-invalid="true"');
    expect(out).toMatch(/ds-notice--danger"[^>]*role="alert"|role="alert"[^>]*class="ds-notice ds-notice--danger"/);
    expect(out).toContain('Could not save your contact details.');
  });
});

describe('<ContactStep>', () => {
  const html = renderToStaticMarkup(<ContactStep slug="acme" onDone={noop} />);

  it('states the purpose once, above the form, because the step has no page title', () => {
    expect(html.split(esc(CONTACT_QUESTION))).toHaveLength(2);
    expect(html.indexOf(esc(CONTACT_QUESTION))).toBeLessThan(html.indexOf('data-testid="contact-form"'));
  });

  it('still saves or skips, and shows the same sortable order', () => {
    expect(html).toContain('>Save<');
    expect(html).toContain('>Not now<');
    expect(html).toContain('aria-label="Move Slack message"');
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
    expect(html).toContain(PHONE_FIELD_MESSAGE);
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
    expect(html).toMatch(/role="alert"[^>]*>unknown time zone/);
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
    expect(html.indexOf('Change order')).toBeLessThan(html.indexOf('class="ds-sortable"'));
    expect(html).toContain(`aria-label="${CONTACT_ORDER_LABEL}"`);
    // what must stay in view stays outside the disclosure
    expect(html.indexOf('</details>')).toBeLessThan(html.indexOf(PHONE_NOT_YET_NOTE));
  });

  it('leaves the list open for Your settings (the default)', () => {
    const html = renderToStaticMarkup(<ContactForm draft={draft} zones={ZONES} onChange={noop} />);
    expect(html).not.toContain('ct-order-more');
    expect(html).not.toContain('Change order');
    expect(html).toContain('class="ds-sortable"');
  });
});

describe('layout hooks', () => {
  it('lays the layer people out on one grid', () => {
    const editor = renderToStaticMarkup(<LayersEditor layers={[{ id: 'l', name: 'P', startsAtLocal: '2026-10-01T09:00', endsAtLocal: null, shift: { kind: 'daily' }, handoffTime: '09:00', memberUserIds: ['u1'], restrictions: [] }]} zone="UTC" members={[{ userId: 'u1', displayName: 'Ada' }] as never} onChange={noop} onSave={noop} />);
    expect(editor).toContain('oc-people oc-people--grid');
  });

  it('draws the method order with the design system list, not with outline buttons', () => {
    const form = renderToStaticMarkup(<ContactForm draft={draftFrom(null, 'UTC')} zones={ZONES} onChange={noop} />);
    expect(form).toContain('class="ds-sortable"');
    expect(form).not.toContain('ds-btn--outline');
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
