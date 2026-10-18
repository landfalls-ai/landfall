// BusinessProcessesBody.test.tsx — specs/20261017-business-process-impact, US2 and v2 slices 2 to 6, rewritten
// for the table and side panel (specs/20261018-ui-overhaul, T076, FR-029). String-rendered: the table is what
// the tab prints; a row's panel is opened on first render with `initialOpenId` (a person opens it with a
// click, which the Playwright spec drives). Every behaviour the old rows had is asserted in the panel.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BusinessProcessesBody,
  bulkConfirmFailureText,
  calibrationText,
  catalogHealthText,
  confirmEach,
  profileSummary,
  systemsText,
  type BusinessProcessesHandlers,
} from './BusinessProcessesBody';
import type { BusinessProcessView } from '../../api';

const noop = async (): Promise<never> => undefined as never;
const handlers: BusinessProcessesHandlers = { create: noop, update: noop, confirm: noop, link: noop, confirmLink: noop, unlink: noop, importAnswers: async () => ({ created: [], skipped: [] }) };
const process = (over: Partial<BusinessProcessView> = {}): BusinessProcessView => ({
  id: 'p1', title: 'Checkout', summary: 'Customers pay', confidence: 'established',
  profile: { owner: 'Payments', criticalityTier: 1, rtoMinutes: 30, workaround: 'Take orders by phone', affectedWho: 'EU customers' },
  links: [{ id: 'l1', toElementId: 'e1', toTitle: 'payments-api', confidence: 'established' }],
  ...over,
});
const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const render = (processes: BusinessProcessView[], isAdmin: boolean, openId: string | null = null) =>
  renderToStaticMarkup(
    <BusinessProcessesBody
      processes={processes}
      technical={[{ id: 'e1', title: 'payments-api' }, { id: 'e2', title: 'orders-db' }]}
      isAdmin={isAdmin}
      busy={false}
      handlers={handlers}
      initialOpenId={openId}
    />,
  );
const inferred = (over: Partial<BusinessProcessView> = {}) =>
  process({ confidence: 'unconfirmed', links: [{ id: 'l1', toElementId: 'e1', toTitle: 'payments-api', confidence: 'unconfirmed' }], ...over });

describe('<BusinessProcessesBody> table (FR-029)', () => {
  it('is a table of Process, Tier, Owner, Systems and Status', () => {
    const html = render([process()], false);
    for (const header of ['Process', 'Tier', 'Owner', 'Systems', 'Status']) expect(html).toContain(`>${header}</th>`);
    expect(html).toContain('aria-label="Business processes"');
    const t = text(html);
    expect(t).toContain('Checkout');
    expect(t).toContain('Tier 1');
    expect(t).toContain('Payments');
    expect(t).toContain('payments-api');
  });

  it('prints no header paragraphs: the section header carries an InfoTip and nothing else explains', () => {
    const html = render([process(), inferred({ id: 'p2', title: 'Orders' })], true);
    expect(text(html)).toContain('Business processes (2)');
    expect(html).toContain('aria-label="About business processes"');
    expect(text(html)).not.toContain('What your organization does');
    expect(text(html)).not.toContain('Business areas shown in the room when a system fails');
    expect(text(html)).not.toContain('are inferred and not yet confirmed');
    expect(html).not.toContain('<p');
  });

  it('labels an inferred process "inferred" in one word, and a documented one "confirmed"', () => {
    const html = render([process(), inferred({ id: 'p2', title: 'Orders' })], false);
    expect(html).toContain('>confirmed<');
    expect(html).toContain('>inferred<');
    // The longer explanation is the badge's hover title, not words on every row.
    expect(text(html)).not.toContain('working theory');
  });

  it('carries at most two controls on a row: a checkbox for an inferred process, and its name', () => {
    const html = render([process(), inferred({ id: 'p2', title: 'Orders' })], true);
    const rows = html.split('<tr').slice(2); // skip the table head row
    for (const row of rows) {
      const controls = (row.match(/<(button|input|select|a)[ >]/g) ?? []).length;
      expect(controls).toBeLessThanOrEqual(2);
    }
    expect(html).not.toContain('>Edit<');
    expect(html).not.toContain('>Confirm process<');
    expect(html).not.toContain('>Remove<');
  });

  it('offers a checkbox only on inferred rows, and only to administrators', () => {
    const procs = [process(), inferred({ id: 'p2', title: 'Orders' })];
    const admin = render(procs, true);
    expect(admin).toContain('aria-label="Select Orders"');
    expect(admin).not.toContain('aria-label="Select Checkout"');
    expect(admin).toContain('aria-label="Select every inferred process"');
    const member = render(procs, false);
    expect(member).not.toContain('type="checkbox"');
  });

  it('has no select-all checkbox when nothing is inferred', () => {
    expect(render([process()], true)).not.toContain('type="checkbox"');
  });

  it('gives an administrator one primary "Add a process" and an overflow menu, and a member neither', () => {
    const admin = render([process()], true);
    expect(admin).toContain('>Add a process<');
    expect(admin.match(/ds-btn--primary/g)).toHaveLength(1);
    expect(admin).toContain('aria-label="More business actions"');
    const member = render([process()], false);
    expect(member).not.toContain('Add a process');
    expect(member).not.toContain('More business actions');
  });

  it('tells an administrator which processes need attention, in one notice', () => {
    const procs = [process({ findings: ['no-owner', 'tier-target-mismatch'] }), process({ id: 'p2', title: 'Invoicing', findings: [] })];
    const admin = render(procs, true);
    expect(text(admin)).toContain('1 of 2 processes needs attention before it can be relied on in an incident.');
    expect(text(admin)).toContain('needs attention');
    const member = render(procs, false);
    expect(text(member)).not.toContain('need attention');
    expect(text(member)).not.toContain('needs attention');
  });

  it('explains an empty catalog in a title, a sentence and two actions, and a member in a title', () => {
    const admin = render([], true);
    expect(text(admin)).toContain('No business processes yet.');
    expect(text(admin)).toContain('Add one, answer a few questions, or upload a business document on the Sources tab.');
    expect(admin).toContain('>Add a process<');
    expect(admin).toContain('>Start from a few questions<');
    const member = render([], false);
    expect(text(member)).toContain('No business processes have been mapped yet.');
    expect(member).not.toContain('Start from a few questions');
  });

  it('shows what is missing in a cell, never a raw id', () => {
    const t = text(render([inferred({ id: '00000000-0000-4000-8000-000000000001', links: [], profile: { owner: null, criticalityTier: null, rtoMinutes: null, workaround: null, affectedWho: null } })], true));
    expect(t).toContain('Not set');
    expect(t).toContain('None yet');
    expect(t).not.toContain('00000000-0000-4000');
  });
});

describe('systemsText', () => {
  it('lists up to two systems, then a count', () => {
    expect(systemsText([])).toBe('None yet');
    expect(systemsText([{ toTitle: 'a' }])).toBe('a');
    expect(systemsText([{ toTitle: 'a' }, { toTitle: 'b' }])).toBe('a, b');
    expect(systemsText([{ toTitle: 'a' }, { toTitle: 'b' }, { toTitle: 'c' }, { toTitle: 'd' }])).toBe('a, b +2');
  });
});

describe('<BusinessProcessesBody> process panel', () => {
  it('shows a process with its profile, workaround and links', () => {
    const html = render([process()], false, 'p1');
    expect(html).toContain('data-testid="business-process-panel"');
    const t = text(html);
    expect(t).toContain('Tier 1, recovery target 30 min, owner Payments, affects EU customers');
    expect(t).toContain('By hand meanwhile: Take orders by phone');
    expect(t).toContain('relies on payments-api');
    expect(t).toContain('Customers pay');
  });

  it('labels an inferred link as inferred, one word', () => {
    const t = text(render([inferred()], false, 'p1'));
    expect(t).toContain('relies on payments-api');
    expect(t).toContain('inferred');
    expect(t).not.toContain('working theory');
  });

  it('offers write actions to administrators only', () => {
    const procs = [inferred()];
    const admin = render(procs, true, 'p1');
    for (const label of ['Confirm process', 'Confirm link', 'Remove', 'Edit', 'Add link']) expect(admin).toContain(label);
    const member = render(procs, false, 'p1');
    for (const label of ['Confirm process', 'Confirm link', 'Remove', 'Edit', 'Add link']) expect(member).not.toContain(label);
  });

  it('offers only systems the process does not already rely on', () => {
    const html = render([process()], true, 'p1');
    expect(html).toContain('orders-db');
    expect(html.match(/<option value="e1">/g)).toBeNull();
  });

  it('explains an unlinked process in the Systems section', () => {
    expect(text(render([process({ links: [] })], false, 'p1'))).toContain('Not linked to any system, so no incident can show it.');
  });

  it('lists what is missing to administrators, leaving out "not linked" which Systems already says', () => {
    const p = process({ findings: ['no-owner', 'no-links', 'tier-target-mismatch'] });
    const admin = text(render([p], true, 'p1'));
    expect(admin).toContain('No owner, so nobody is named to decide or to tell.');
    expect(admin).toContain('longer than its tier usually allows');
    expect(admin.match(/Not linked to any system, so no incident can show it\./g) ?? []).toHaveLength(0);
    expect(text(render([p], false, 'p1'))).not.toContain('No owner');
  });

  it('names a calibration suggestion, for everyone', () => {
    const html = renderToStaticMarkup(
      <BusinessProcessesBody
        processes={[process()]}
        technical={[]}
        calibration={{ incidentsConsidered: 5, processes: [{ processId: 'p1', title: 'Checkout', predictedNotHurt: 3, hurtMapped: 0, hurtUnmapped: 0, review: 'soft-dependency' }] }}
        isAdmin={false}
        busy={false}
        handlers={handlers}
        initialOpenId="p1"
      />,
    );
    expect(text(html)).toContain('At risk in 3 of the last 5 closed incidents');
  });

  it('closes when the process is gone, and prints no panel when none is open', () => {
    expect(render([process()], true, 'missing')).not.toContain('business-process-panel');
    expect(render([process()], true)).not.toContain('business-process-panel');
  });

  it('never prints a raw id', () => {
    expect(render([process({ id: '00000000-0000-4000-8000-000000000001' })], true, '00000000-0000-4000-8000-000000000001')).not.toContain('00000000-0000-4000');
  });
});

describe('profileSummary', () => {
  it('is null for an empty profile and skips what is not set', () => {
    expect(profileSummary({ owner: null, criticalityTier: null, rtoMinutes: null, workaround: null, affectedWho: null })).toBeNull();
    expect(profileSummary({ owner: 'Ops', criticalityTier: null, rtoMinutes: 15, workaround: null, affectedWho: null })).toBe('recovery target 15 min, owner Ops');
  });
});

describe('<BusinessProcessesBody> SLO bindings (specs/20261017-business-impact-v2 slice 2)', () => {
  const withSlo: BusinessProcessesHandlers = { ...handlers, bindSlo: noop, unbindSlo: noop };
  const renderSlo = (p: BusinessProcessView, isAdmin: boolean, h = withSlo) =>
    renderToStaticMarkup(
      <BusinessProcessesBody processes={[p]} technical={[]} slos={[{ id: 's1', name: 'checkout-availability' }, { id: 's2', name: 'orders-latency' }]} isAdmin={isAdmin} busy={false} handlers={h} initialOpenId="p1" />,
    );

  it('shows a binding and whether it is authoritative, to everyone', () => {
    const html = renderSlo(process({ slos: [{ sloId: 's1', name: 'checkout-availability', authoritative: false }] }), false);
    expect(text(html)).toContain('measured by SLO checkout-availability');
    expect(html).toContain('working theory');
    expect(html).not.toContain('Mark authoritative');
    expect(html).not.toContain('Add SLO');
  });

  it('puts what an authoritative binding means in an InfoTip, not on a button title', () => {
    const html = renderSlo(process({ slos: [{ sloId: 's1', name: 'checkout-availability', authoritative: false }] }), true);
    expect(html).toContain('aria-label="About SLO bindings"');
    expect(html).not.toContain('title="When a linked SLO');
  });

  it('lets an administrator add an unbound SLO, toggle authoritative and remove', () => {
    const html = renderSlo(process({ slos: [{ sloId: 's1', name: 'checkout-availability', authoritative: true }] }), true);
    expect(html).toContain('authoritative');
    expect(html).toContain('Not authoritative');
    expect(html).toContain('Add SLO');
    expect(html).toContain('orders-latency');
    expect(html).not.toContain('<option value="s1">');
  });

  it('shows nothing about SLOs when none are bound and the caller cannot bind', () => {
    const html = renderSlo(process({ slos: [] }), true, handlers);
    expect(html).not.toContain('Measured by SLO');
    expect(html).not.toContain('aria-label="SLOs"');
  });
});

describe('calibrationText (v2 slice 3)', () => {
  const c = (over: Partial<import('../../api').ProcessCalibrationView>) => ({ processId: 'p1', title: 'Checkout', predictedNotHurt: 0, hurtMapped: 0, hurtUnmapped: 0, review: null, ...over });
  it('suggests linking a process hurt without a link', () => {
    expect(calibrationText(c({ hurtUnmapped: 2, review: 'missing-link' }), 10)).toBe(
      'Reported affected in 2 of the last 10 closed incidents without a link to what was touched. Consider linking it to the systems involved.',
    );
    expect(calibrationText(c({ hurtUnmapped: 1, review: 'missing-link' }), 1)).toContain('Reported affected in the last closed incident');
  });
  it('suggests reviewing a link that predicted harm that never came', () => {
    expect(calibrationText(c({ predictedNotHurt: 4, review: 'soft-dependency' }), 12)).toContain('At risk in 4 of the last 12 closed incidents and never reported affected');
  });
  it('is quiet with nothing to say', () => {
    expect(calibrationText(c({}), 10)).toBeNull();
    expect(calibrationText(undefined, 10)).toBeNull();
    expect(calibrationText(c({ hurtMapped: 1 }), 0)).toBeNull();
    expect(calibrationText(c({ hurtMapped: 1 }), 1)).toBe('Affected in the last closed incident.');
    expect(calibrationText(c({ hurtMapped: 2, predictedNotHurt: 1 }), 5)).toBe('Affected in 2 of the last 5 closed incidents; at risk without harm in 1 of the last 5 closed incidents.');
  });
});

describe('catalog checks (v2 slice 4)', () => {
  it('agrees in number', () => {
    expect(catalogHealthText([{ findings: ['no-owner'] }, { findings: ['no-links'] }, {}])).toBe('2 of 3 processes need attention before they can be relied on in an incident.');
  });
  it('says nothing when the catalog is in good shape', () => {
    expect(catalogHealthText([{ findings: [] }, {}])).toBeNull();
    expect(catalogHealthText([])).toBeNull();
  });
});

describe('subscriptions (v2 slice 6)', () => {
  const withSubs: BusinessProcessesHandlers = { ...handlers, subscribe: noop, unsubscribe: noop };
  const renderSubs = (p: BusinessProcessView, isAdmin: boolean) =>
    renderToStaticMarkup(<BusinessProcessesBody processes={[p]} technical={[]} isAdmin={isAdmin} busy={false} handlers={withSubs} initialOpenId="p1" />);

  it('shows where updates go to everyone, and lets administrators add and remove channels', () => {
    const p = process({ subscriptions: ['#exec-updates'] });
    const member = renderSubs(p, false);
    expect(text(member)).toContain('Updates go to');
    expect(member).toContain('#exec-updates');
    expect(member).not.toContain('Send updates');
    const admin = renderSubs(p, true);
    expect(admin).toContain('Send updates');
    expect(admin).toContain('Stop updates to #exec-updates');
  });

  it('explains automatic updates in an InfoTip', () => {
    expect(renderSubs(process({ subscriptions: ['#exec-updates'] }), true)).toContain('aria-label="About automatic updates"');
  });

  it('shows nothing about updates to a member when none are set', () => {
    const html = renderSubs(process({ subscriptions: [] }), false);
    expect(text(html)).not.toContain('Updates go to');
    expect(html).not.toContain('aria-label="Updates"');
  });
});

describe('confirmEach (bulk "Confirm selected")', () => {
  it('confirms every id when all go through', async () => {
    const seen: string[] = [];
    const outcome = await confirmEach(new Set(['a', 'b']), async (id) => void seen.push(id));
    expect(seen).toEqual(['a', 'b']);
    expect(outcome).toEqual({ confirmed: ['a', 'b'], failed: 0 });
  });

  it('keeps going past a failure, and reports which went through, how many did not, and the first reason', async () => {
    const outcome = await confirmEach(['a', 'b', 'c', 'd'], async (id) => {
      if (id === 'b') throw new Error('forbidden');
      if (id === 'd') throw new Error('conflict');
    });
    expect(outcome.confirmed).toEqual(['a', 'c']);
    expect(outcome.failed).toBe(2);
    expect((outcome.firstError as Error).message).toBe('forbidden');
  });

  it('says how many failed, of how many, in one sentence a person can act on', async () => {
    const outcome = await confirmEach(['a', 'b', 'c'], async (id) => {
      if (id !== 'a') throw new Error('Failed to fetch');
    });
    expect(bulkConfirmFailureText(outcome)).toBe(
      "2 of 3 processes could not be confirmed. Couldn't reach the server. Check your connection and try again.",
    );
    const single = await confirmEach(['a'], async () => {
      throw new Error('You need to be an administrator to do that.');
    });
    expect(bulkConfirmFailureText(single)).toBe('1 of 1 process could not be confirmed. You need to be an administrator to do that.');
  });
});
