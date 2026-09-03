// AdmissionPolicyConfig.test.tsx — Main-Context Governance T063.
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale (the
// `BeaconSettings.test.tsx` convention). The first render is the loading
// state; the mode table is asserted directly so the three-state gate the
// server accepts is exactly what the UI can write, enforcing first.
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  getAdmissionPolicy: jest.fn(() => new Promise(() => undefined)),
  setAdmissionPolicy: jest.fn(),
}));

import { AdmissionPolicyConfig, GATE_MODE_OPTIONS } from './AdmissionPolicyConfig';

describe('AdmissionPolicyConfig', () => {
  it('renders the admission gate card in its loading state on first render', () => {
    const html = renderToStaticMarkup(<AdmissionPolicyConfig slug="acme" />);
    expect(html).toContain('Admission gate');
    expect(html).toContain('Loading');
  });

  it('offers exactly the three gate modes the server accepts, enforcing first and named as the default', () => {
    expect(GATE_MODE_OPTIONS.map((o) => o.id)).toEqual(['on', 'shadow', 'off']);
    expect(GATE_MODE_OPTIONS[0].label).toContain('default');
  });
});
