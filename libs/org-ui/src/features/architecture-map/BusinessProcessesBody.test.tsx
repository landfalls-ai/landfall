import { renderToStaticMarkup } from 'react-dom/server';
import { BusinessProcessesBody, calibrationText, catalogHealthText, profileSummary, type BusinessProcessesHandlers } from './BusinessProcessesBody';
import type { BusinessProcessView } from '../../api';

const noop = async (): Promise<never> => undefined as never;
const handlers: BusinessProcessesHandlers = { create: noop, update: noop, confirm: noop, link: noop, confirmLink: noop, unlink: noop, importAnswers: async () => ({ created: [], skipped: [] }) };
const process = (over: Partial<BusinessProcessView> = {}): BusinessProcessView => ({
  id: 'p1', title: 'Checkout', summary: 'Customers pay', confidence: 'established',
  profile: { owner: 'Payments', criticalityTier: 1, rtoMinutes: 30, workaround: 'Take orders by phone', affectedWho: 'EU customers' },
  links: [{ id: 'l1', toElementId: 'e1', toTitle: 'payments-api', confidence: 'established' }],
  ...over,
});
const render = (processes: BusinessProcessView[], isAdmin: boolean) =>
  renderToStaticMarkup(<BusinessProcessesBody processes={processes} technical={[{ id: 'e1', title: 'payments-api' }, { id: 'e2', title: 'orders-db' }]} isAdmin={isAdmin} busy={false} handlers={handlers} />);

describe('<BusinessProcessesBody>', () => {
  it('shows a process with its profile, workaround and links', () => {
    const html = render([process()], false);
    expect(html).toContain('Checkout');
    expect(html).toContain('Tier 1, recovery target 30 min, owner Payments, affects EU customers');
    expect(html).toContain('By hand meanwhile: Take orders by phone');
    expect(html).toContain('relies on payments-api');
    expect(html).toContain('confirmed');
  });

  it('labels an inferred process and an inferred link as working theories, and counts them', () => {
    const html = render([process({ confidence: 'unconfirmed', links: [{ id: 'l1', toElementId: 'e1', toTitle: 'payments-api', confidence: 'unconfirmed' }] })], false);
    expect(html).toContain('inferred (working theory)');
    expect(html).toContain('1 process is inferred and not yet confirmed');
  });

  it('offers write actions to administrators only', () => {
    const inferred = process({ confidence: 'unconfirmed', links: [{ id: 'l1', toElementId: 'e1', toTitle: 'payments-api', confidence: 'unconfirmed' }] });
    const admin = render([inferred], true);
    for (const text of ['Add a process', 'Start from a few questions', 'Confirm process', 'Confirm link', 'Remove', 'Edit', 'Add link']) expect(admin).toContain(text);
    const member = render([inferred], false);
    for (const text of ['Add a process', 'Start from a few questions', 'Confirm process', 'Confirm link', 'Remove', 'Edit', 'Add link']) expect(member).not.toContain(text);
  });

  it('offers only systems the process does not already rely on', () => {
    const html = render([process()], true);
    expect(html).toContain('orders-db');
    expect(html.match(/<option value="e1">/g)).toBeNull();
  });

  it('explains an unlinked process and an empty catalog', () => {
    expect(render([process({ links: [] })], false)).toContain('Not linked to any system yet');
    expect(render([], true)).toContain('No business processes yet. Add one, answer a few questions, or upload a document.');
    expect(render([], false)).toContain('No business processes have been mapped yet.');
  });

  it('never prints a raw id', () => {
    expect(render([process({ id: '00000000-0000-4000-8000-000000000001' })], true)).not.toContain('00000000-0000-4000');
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
      <BusinessProcessesBody processes={[p]} technical={[]} slos={[{ id: 's1', name: 'checkout-availability' }, { id: 's2', name: 'orders-latency' }]} isAdmin={isAdmin} busy={false} handlers={h} />,
    );

  it('shows a binding and whether it is authoritative, to everyone', () => {
    const html = renderSlo(process({ slos: [{ sloId: 's1', name: 'checkout-availability', authoritative: false }] }), false);
    expect(html).toContain('measured by SLO checkout-availability');
    expect(html).toContain('working theory');
    expect(html).not.toContain('Mark authoritative');
    expect(html).not.toContain('Add SLO');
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
  it('renders on the process row', () => {
    const html = renderToStaticMarkup(
      <BusinessProcessesBody
        processes={[process()]}
        technical={[]}
        calibration={{ incidentsConsidered: 5, processes: [c({ predictedNotHurt: 3, review: 'soft-dependency' })] }}
        isAdmin={false}
        busy={false}
        handlers={handlers}
      />,
    );
    expect(html).toContain('At risk in 3 of the last 5 closed incidents');
  });
});

describe('catalog checks (v2 slice 4)', () => {
  it('summarises how many processes need attention and lists each finding to administrators', () => {
    const procs = [process({ findings: ['no-owner', 'tier-target-mismatch'] }), process({ id: 'p2', title: 'Invoicing', findings: [] })];
    const admin = renderToStaticMarkup(<BusinessProcessesBody processes={procs} technical={[]} isAdmin busy={false} handlers={handlers} />);
    expect(admin).toContain('1 of 2 processes needs attention before it can be relied on in an incident.');
    expect(admin).toContain('No owner, so nobody is named to decide or to tell.');
    expect(admin).toContain('longer than its tier usually allows');
    const member = renderToStaticMarkup(<BusinessProcessesBody processes={procs} technical={[]} isAdmin={false} busy={false} handlers={handlers} />);
    expect(member).not.toContain('need attention');
    expect(member).not.toContain('No owner');
  });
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
  it('shows where updates go to everyone, and lets administrators add and remove channels', () => {
    const p = process({ subscriptions: ['#exec-updates'] });
    const member = renderToStaticMarkup(<BusinessProcessesBody processes={[p]} technical={[]} isAdmin={false} busy={false} handlers={withSubs} />);
    expect(member).toContain('Updates go to');
    expect(member).toContain('#exec-updates');
    expect(member).not.toContain('Send updates');
    const admin = renderToStaticMarkup(<BusinessProcessesBody processes={[p]} technical={[]} isAdmin busy={false} handlers={withSubs} />);
    expect(admin).toContain('Send updates');
    expect(admin).toContain('Stop updates to #exec-updates');
  });
  it('shows nothing about updates to a member when none are set', () => {
    const html = renderToStaticMarkup(<BusinessProcessesBody processes={[process({ subscriptions: [] })]} technical={[]} isAdmin={false} busy={false} handlers={withSubs} />);
    expect(html).not.toContain('Updates go to');
  });
});
