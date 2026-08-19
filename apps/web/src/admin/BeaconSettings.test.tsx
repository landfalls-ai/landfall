// BeaconSettings.test.tsx — feature 20260819 (Org-Editable Agent
// Definitions). Jest, renderToStaticMarkup, no jsdom (this app's established
// convention) — `../api` mocked wholesale since the real client uses
// `import.meta`. Interactive state (save/revert) lives in component
// useState + async load, not testable without jsdom here; this exercises
// the synchronous first-render (loading) state and the guardrail copy,
// matching the scope of this session's other settings-screen tests
// (WorkflowSettings.test.tsx, GrandboPage.test.tsx).
import { renderToStaticMarkup } from 'react-dom/server';
import { BeaconSettings } from './BeaconSettings';

jest.mock('../api', () => ({
  getAgentDefinition: jest.fn(() => new Promise(() => undefined)), // never resolves — locks the loading state
  putAgentDefinition: jest.fn(),
}));

describe('BeaconSettings', () => {
  it('renders the loading state on first render, before the query resolves', () => {
    const html = renderToStaticMarkup(<BeaconSettings slug="acme" />);
    expect(html).toContain('Loading');
    // The guardrail copy (FR-007) only renders once the real view loads —
    // confirms the component defers to the loading state rather than
    // rendering guardrail text prematurely against undefined data.
    expect(html).not.toContain('tone and guidance only');
  });
});
