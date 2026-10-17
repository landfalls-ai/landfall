import { renderToStaticMarkup } from 'react-dom/server';
import { BusinessProcessesBody, profileSummary, type BusinessProcessesHandlers } from './BusinessProcessesBody';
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
