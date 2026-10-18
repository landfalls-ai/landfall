// RetractionDeliveryConfig.test.tsx — Main-Context Governance T052.
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale — the
// convention `AgentInstructionsSettings.test.tsx` states. Only the synchronous first render
// is exercised; the option table is asserted directly so the three closed modes
// are the only ones this screen can ever submit.
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  getGovernanceSettings: jest.fn(() => new Promise(() => undefined)),
  setGovernanceSettings: jest.fn(),
}));

import { RETRACTION_DELIVERY_OPTIONS, RetractionDeliveryConfig } from './RetractionDeliveryConfig';

describe('RetractionDeliveryConfig', () => {
  it('renders one compact row on first render: an h2, an info tip and the loading state (specs/20261018-ui-overhaul T064)', () => {
    const html = renderToStaticMarkup(<RetractionDeliveryConfig slug="acme" />);
    expect(html).toContain('Retraction delivery');
    expect(html).toContain('Loading');
    expect(html).toContain('data-testid="retraction-delivery-config"');
    expect(html).toContain('aria-label="About retraction delivery"');
    expect(html.match(/<h2/g)).toHaveLength(1);
    expect(html).not.toContain('<h1');
    // The paragraph that restated the title is gone.
    expect(html).not.toContain('This decides how loudly');
  });

  it('keeps each mode to one short line, so all three fit in the info tip', () => {
    for (const o of RETRACTION_DELIVERY_OPTIONS) expect(o.help.split(/\s+/).length).toBeLessThanOrEqual(8);
  });

  it('offers exactly the three closed modes, default first', () => {
    expect(RETRACTION_DELIVERY_OPTIONS.map((o) => o.id)).toEqual(['urgency-routing', 'always-interrupt', 'next-interaction']);
    expect(RETRACTION_DELIVERY_OPTIONS[0].label).toContain('default');
  });
});

// ---- the select (specs/20261018-ui-overhaul T064) -----------------------------

import { act } from 'react';
import { getGovernanceSettings, setGovernanceSettings } from '../api';
import { byTag, installHostGlobals, mountOn, settle, unmount, type Mounted } from '../testing/hostNode';

describe('RetractionDeliveryConfig select', () => {
  const getMock = getGovernanceSettings as jest.MockedFunction<typeof getGovernanceSettings>;
  const setMock = setGovernanceSettings as jest.MockedFunction<typeof setGovernanceSettings>;
  const SETTINGS = { retractionDeliveryMode: 'urgency-routing' as const, retractionDeliveryModes: ['urgency-routing' as const], adminAdmitEnabled: true };
  let mounted: Mounted | null = null;
  beforeAll(installHostGlobals);
  afterEach(async () => {
    await unmount(mounted);
    mounted = null;
    getMock.mockReset();
    setMock.mockReset();
  });

  it('shows the stored mode and PATCHes the one that is picked', async () => {
    getMock.mockResolvedValue(SETTINGS);
    setMock.mockResolvedValue({ ...SETTINGS, retractionDeliveryMode: 'always-interrupt' });
    mounted = await mountOn(<RetractionDeliveryConfig slug="acme" />);
    const select = byTag(mounted.container, 'select')[0];
    expect(select.reactProps()['value']).toBe('urgency-routing');
    expect(byTag(mounted.container, 'option').map((o) => o.textContent)).toEqual(['Urgency routing (default)', 'Always interrupt', 'Next interaction only']);

    await act(async () => {
      (select.reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'always-interrupt' } });
    });
    await settle();
    expect(setMock).toHaveBeenCalledWith('acme', { retractionDeliveryMode: 'always-interrupt' });
    expect(byTag(mounted.container, 'select')[0].reactProps()['value']).toBe('always-interrupt');
  });

  it('reverts to the previous mode and shows the error when the PATCH is refused', async () => {
    getMock.mockResolvedValue(SETTINGS);
    setMock.mockRejectedValue(new Error('You must be an organization admin to change governance settings.'));
    mounted = await mountOn(<RetractionDeliveryConfig slug="acme" />);
    await act(async () => {
      (byTag(mounted!.container, 'select')[0].reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'next-interaction' } });
    });
    await settle();
    expect(byTag(mounted.container, 'select')[0].reactProps()['value']).toBe('urgency-routing');
    expect(mounted.container.textContent).toContain('You must be an organization admin to change governance settings.');
  });
});
