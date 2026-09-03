// RetractionDeliveryConfig.test.tsx — Main-Context Governance T052.
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale — the
// convention `BeaconSettings.test.tsx` states. Only the synchronous first render
// is exercised; the option table is asserted directly so the three closed modes
// are the only ones this screen can ever submit.
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  getGovernanceSettings: jest.fn(() => new Promise(() => undefined)),
  setGovernanceSettings: jest.fn(),
}));

import { RETRACTION_DELIVERY_OPTIONS, RetractionDeliveryConfig } from './RetractionDeliveryConfig';

describe('RetractionDeliveryConfig', () => {
  it('renders the setting card with its title and loading state on first render', () => {
    const html = renderToStaticMarkup(<RetractionDeliveryConfig slug="acme" />);
    expect(html).toContain('Retraction delivery');
    expect(html).toContain('Loading');
    expect(html).toContain('data-testid="retraction-delivery-config"');
  });

  it('offers exactly the three closed modes, default first', () => {
    expect(RETRACTION_DELIVERY_OPTIONS.map((o) => o.id)).toEqual(['urgency-routing', 'always-interrupt', 'next-interaction']);
    expect(RETRACTION_DELIVERY_OPTIONS[0].label).toContain('default');
  });
});
