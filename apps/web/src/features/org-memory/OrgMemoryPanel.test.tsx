// OrgMemoryPanel.test.tsx — Jest, renderToStaticMarkup, no jsdom (matches this
// app's convention). `../../api` is mocked wholesale since the real client
// uses `import.meta`, incompatible with Jest's node environment (R12).
// Interactive state (edit/save/delete) lives in `useOrgMemory`'s React Query
// mutations, not testable without jsdom here — the presentational pure helper
// (`statusTone`) and the synchronous first-render (loading) state are what
// this file actually exercises.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { OrgMemoryPanel, statusTone } from './OrgMemoryPanel';

jest.mock('../../api', () => ({
  listMemoryEntries: jest.fn().mockResolvedValue([]),
  correctMemoryEntry: jest.fn(),
  deleteMemoryEntry: jest.fn(),
}));

describe('statusTone', () => {
  it('maps each status to the right badge tone', () => {
    expect(statusTone('active')).toBe('success');
    expect(statusTone('conflicted')).toBe('danger');
    expect(statusTone('downgraded')).toBe('warning');
    expect(statusTone('deleted')).toBe('neutral');
  });
});

describe('OrgMemoryPanel', () => {
  it('renders the loading skeleton on first render, before the query resolves', () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <OrgMemoryPanel slug="acme" />
      </QueryClientProvider>,
    );
    // SkeletonLines renders aria-hidden bars, not the "Org memory" heading —
    // confirms the panel defers to the loading state rather than rendering
    // stale/empty content before the first fetch completes.
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('Org memory');
  });
});
