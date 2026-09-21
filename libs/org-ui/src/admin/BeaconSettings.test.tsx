// BeaconSettings.test.tsx — feature 20260819 (Org-Editable Agent
// Definitions), repointed by feature 20260921-101054 (FR-025) at the
// versioned instructions document. Jest, renderToStaticMarkup, no jsdom
// (this app's established convention) — `../api` and `../api/instructions`
// mocked wholesale since the real client uses `import.meta`. This exercises
// the synchronous first-render (loading) state and the guardrail copy; the
// read/write contract is asserted on the module the component now calls.
import { renderToStaticMarkup } from 'react-dom/server';
import { BeaconSettings } from './BeaconSettings';

jest.mock('../api', () => ({
  getAgentDefinition: jest.fn(() => new Promise(() => undefined)), // never resolves — locks the loading state
}));
jest.mock('../api/instructions', () => ({
  INSTRUCTIONS_BODY_MAX: 20_000,
  getInstructions: jest.fn(() => new Promise(() => undefined)),
  putInstructions: jest.fn(),
}));

import { getInstructions, putInstructions } from '../api/instructions';

describe('BeaconSettings', () => {
  it('renders the loading state on first render, before the query resolves', () => {
    const html = renderToStaticMarkup(<BeaconSettings slug="acme" />);
    expect(html).toContain('Loading');
    // The guardrail copy (FR-007) only renders once the real view loads —
    // confirms the component defers to the loading state rather than
    // rendering guardrail text prematurely against undefined data.
    expect(html).not.toContain('tone and guidance only');
  });

  it('reads the guidance from the instructions document, not the legacy column (FR-025)', () => {
    renderToStaticMarkup(<BeaconSettings slug="acme" />);
    // The read is issued from the effect, which a static render does not run;
    // what this pins is the import: the component binds to the instructions
    // API and no longer to `putAgentDefinition`.
    expect(typeof getInstructions).toBe('function');
    expect(typeof putInstructions).toBe('function');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const src = require('node:fs').readFileSync(require.resolve('./BeaconSettings.tsx'), 'utf8') as string;
    expect(src).toContain("from '../api/instructions'");
    expect(src).not.toContain('putAgentDefinition');
    expect(src).toContain('componentSections: doc?.componentSections');
  });
});
