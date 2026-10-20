// vendorStatus.test.tsx: specs/20261018-ui-overhaul (T058, FR-019, FR-023).
// Vendor Status Watch as the provider's detail: one not-turned-on banner with no
// address, a compact list with a Watch switch, a blind watch kept red, and the
// Needs attention list hidden at zero.
import { renderToStaticMarkup } from 'react-dom/server';
import type { VendorStatusMatchView, VendorStatusProviderView } from '../../api';
import { NeedsAttentionList } from './NotifiedMatchesInbox';
import {
  ProviderWatchView,
  RESPONSE_OPTIONS,
  VENDOR_STATUS_WATCH_NOT_TURNED_ON,
  WATCH_TIP,
  responseInput,
  responseValue,
  watchLockedReason,
  type ProviderWatchViewProps,
} from './ProviderWatchPanel';

const noop = (): void => undefined;

const view = (provider: VendorStatusProviderView['provider'], extra: Partial<VendorStatusProviderView> = {}): VendorStatusProviderView => ({
  provider,
  displayName: provider[0].toUpperCase() + provider.slice(1),
  entitled: true,
  subscription: null,
  health: { lastSuccessAt: '2026-10-17T12:00:00Z', blindSince: null, consecutiveFailures: 0 },
  ...extra,
});

const base: ProviderWatchViewProps = {
  views: [view('stripe'), view('cloudflare')],
  isLoading: false,
  isAdmin: true,
  saving: false,
  error: null,
  onWatch: noop,
  onResponse: noop,
};
const render = (props: Partial<ProviderWatchViewProps>) =>
  renderToStaticMarkup(<ProviderWatchView {...base} {...props} />);

describe('the not-turned-on banner', () => {
  const locked = [view('stripe', { entitled: false }), view('cloudflare', { entitled: false }), view('datadog', { entitled: false }), view('github', { entitled: false })];

  it('appears once for the whole list, names no address and no plan', () => {
    expect(VENDOR_STATUS_WATCH_NOT_TURNED_ON).toBe('Not turned on for your organization.');
    const html = render({ views: locked });
    expect(html.match(/Not turned on for your organization\./g)).toHaveLength(1);
    expect(html).not.toContain('@');
    expect(html).not.toMatch(/upgrade|paid|price/i);
    expect(html).not.toContain('Write to');
  });

  it('is absent when the organization is entitled', () => {
    expect(render({})).not.toContain('Not turned on');
  });

  it('disables every Watch switch behind a focusable wrapper', () => {
    const html = render({ views: locked });
    expect(html.match(/role="switch"/g)).toHaveLength(4);
    expect(html.match(/disabled=""/g)).toHaveLength(4);
    expect(html).toContain('integ-use-locked');
  });
});

describe('why the Watch controls are locked', () => {
  it('Admins only wins over Not turned on: a member cannot flip the switch whatever the organization has', () => {
    expect(watchLockedReason(false, false)).toBe('Admins only');
    expect(watchLockedReason(true, false)).toBe('Admins only');
  });

  it('an admin is told Not turned on only when the organization is not entitled, and is not locked otherwise', () => {
    expect(watchLockedReason(false, true)).toBe('Not turned on');
    expect(watchLockedReason(true, true)).toBeNull();
  });

  it('a member of an entitled organization sees the switches disabled and no not-turned-on banner', () => {
    const html = render({ isAdmin: false });
    expect(html).not.toContain('Not turned on');
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('integ-use-locked');
  });
});

describe('the vendor list', () => {
  it('is one row per vendor with its name, state and a Watch switch, and no Update or Stop buttons', () => {
    const html = render({});
    expect(html.match(/class="integ-vs-row"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Watch Stripe"');
    expect(html).toContain('Last read');
    expect(html).not.toContain('>Update<');
    expect(html).not.toContain('Stop watching');
    expect(html).not.toContain('<select');
    expect(html).toContain('aria-label="About Vendor Status Watch"');
    expect(WATCH_TIP).toBe('Matches vendor outages to your Architecture Map.');
  });

  it('keeps a blind watch visible in the danger style, never healthy', () => {
    const html = render({
      views: [view('stripe', { health: { lastSuccessAt: null, blindSince: '2026-09-13T08:00:00Z', consecutiveFailures: 9 } })],
    });
    expect(html).toMatch(/integ-vs-state--blind[^>]*>[\s\S]*Blind since/);
    expect(html).not.toContain('Last read');
  });

  it('says a never-polled vendor has not been polled', () => {
    const html = render({ views: [view('stripe', { health: { lastSuccessAt: null, blindSince: null, consecutiveFailures: 0 } })] });
    expect(html).toContain('Not yet polled');
  });

  it('shows the response select only for a vendor being watched', () => {
    const watched = view('stripe', { subscription: { responseLevel: 'notify', severityThreshold: null, enabled: true } });
    const html = render({ views: [watched, view('cloudflare')] });
    expect(html.match(/<select/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Response for Stripe"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    for (const o of RESPONSE_OPTIONS) expect(html).toContain(`>${o.label}<`);
  });

  it('leaves a member a read-only list with the reason', () => {
    const html = render({ isAdmin: false });
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).not.toContain('Not turned on');
  });

  it('shows a failed write as a danger notice', () => {
    const html = render({ error: 'Could not update this watch.' });
    expect(html).toContain('ds-notice--danger');
    expect(html).toContain('Could not update this watch.');
  });

  it('shows a skeleton while loading, and no banner', () => {
    const html = render({ isLoading: true, views: [] });
    expect(html).toContain('aria-hidden');
    expect(html).not.toContain('Not turned on');
  });
});

describe('the response mapping', () => {
  it('reads a stored subscription into one select value and back', () => {
    expect(responseValue(null)).toBe('notify');
    expect(responseValue({ responseLevel: 'notify', severityThreshold: null, enabled: true })).toBe('notify');
    expect(responseValue({ responseLevel: 'auto-incident', severityThreshold: 'critical', enabled: true })).toBe('auto:critical');
    expect(responseValue({ responseLevel: 'auto-incident', severityThreshold: null, enabled: true })).toBe('auto:major');
    expect(responseInput('notify')).toEqual({ responseLevel: 'notify', enabled: true });
    expect(responseInput('auto:minor')).toEqual({ responseLevel: 'auto-incident', severityThreshold: 'minor', enabled: true });
  });
});

describe('Needs attention', () => {
  const match = (id: string, confidence: VendorStatusMatchView['elementConfidence']): VendorStatusMatchView => ({
    id,
    provider: 'stripe',
    advisoryTitle: 'Elevated API errors',
    advisoryUrl: 'https://status.stripe.test/1',
    impact: 'major',
    matchedElementTitle: 'Checkout payments',
    elementConfidence: confidence,
    matchReasoning: 'Checkout calls Stripe.',
    outcome: 'notified',
    incidentId: null,
    createdAt: '2026-10-17T12:00:00Z',
  });

  it('renders nothing at zero, not a "none" sentence', () => {
    expect(renderToStaticMarkup(<NeedsAttentionList matches={[]} declaring={false} onDeclare={noop} />)).toBe('');
  });

  it('lists each notification with one Declare incident action and its confidence', () => {
    const html = renderToStaticMarkup(
      <NeedsAttentionList matches={[match('a', 'unconfirmed'), match('b', 'established')]} declaring={false} onDeclare={noop} />,
    );
    expect(html).toContain('Needs attention');
    expect(html.match(/>Declare incident</g)).toHaveLength(2);
    expect(html).toContain('Inferred dependency');
    expect(html).toContain('Confirmed dependency');
    expect(html).toContain("provider&#x27;s own advisory");
    expect(html).not.toMatch(/[–—]/);
  });

  it('shows a viewer the notification and no way to declare it from here', () => {
    const html = renderToStaticMarkup(
      <NeedsAttentionList matches={[match('a', 'unconfirmed')]} declaring={false} onDeclare={noop} readOnly />,
    );
    expect(html).toContain('Needs attention');
    expect(html).toContain('Inferred dependency');
    expect(html).not.toContain('Declare incident');
    expect(html).not.toContain('<button');
  });

  it('marks the action busy while one is being declared, and busy only then', () => {
    const html = renderToStaticMarkup(<NeedsAttentionList matches={[match('a', 'established')]} declaring onDeclare={noop} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
    const idle = renderToStaticMarkup(<NeedsAttentionList matches={[match('a', 'established')]} declaring={false} onDeclare={noop} />);
    expect(idle).not.toContain('aria-busy');
    expect(idle).not.toContain('disabled');
  });
});
