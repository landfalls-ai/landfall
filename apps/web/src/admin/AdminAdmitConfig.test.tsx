// AdminAdmitConfig.test.tsx — feature 20260904-095747 T025 (D2 / FR-009).
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale — the
// convention `RetractionDeliveryConfig.test.tsx` and `BeaconSettings.test.tsx`
// state. Only the synchronous first render is exercised; the label the spec
// names is asserted directly so the setting is findable by the words the
// docs and the 409 message use.
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  getGovernanceSettings: jest.fn(() => new Promise(() => undefined)),
  setGovernanceSettings: jest.fn(),
}));

import { ADMIN_ADMIT_LABEL, AdminAdmitConfig } from './AdminAdmitConfig';

describe('AdminAdmitConfig', () => {
  it('renders the setting card with its title, description and loading state on first render', () => {
    const html = renderToStaticMarkup(<AdminAdmitConfig slug="acme" />);
    expect(html).toContain('data-testid="admin-admit-config"');
    expect(html).toContain('Direct admission by admins');
    expect(html).toContain('Members never see it either way');
    expect(html).toContain('Loading');
  });

  it('names the toggle exactly as the spec does (FR-009)', () => {
    expect(ADMIN_ADMIT_LABEL).toBe('Admins may admit items directly');
  });
});
