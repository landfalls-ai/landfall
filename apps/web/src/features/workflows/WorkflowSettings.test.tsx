// WorkflowSettings.test.tsx — feature 20260818 (incident-lifecycle-workflows,
// User Story 5). Jest, renderToStaticMarkup, no jsdom (matches this app's
// established convention, e.g. GrandboPage.test.tsx) — `../../api` mocked
// wholesale since the real client uses `import.meta`. Interactive state
// (per-step edit/add/remove, save) lives in component useState + React
// Query mutations, not testable without jsdom here; this exercises the
// synchronous first-render (loading) state, same scope as the precedent.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkflowSettings } from './WorkflowSettings';

jest.mock('../../api', () => ({
  getWorkflowConfig: jest.fn().mockResolvedValue({ stages: {} }),
  putWorkflowConfig: jest.fn(),
  getWorkflowOperations: jest.fn().mockResolvedValue([]),
  listProviders: jest.fn().mockResolvedValue([]),
}));

describe('WorkflowSettings', () => {
  it('renders the loading skeleton on first render, before the query resolves', () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <WorkflowSettings slug="acme" />
      </QueryClientProvider>,
    );
    expect(html).not.toContain('Workflows');
    expect(html).toContain('aria-hidden');
  });
});
