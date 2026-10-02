// GrandboPage.test.tsx — was OrgMemoryPanel.test.tsx (feature 054), relocated
// + extended for the Grandbo epic (R6). Jest, renderToStaticMarkup, no jsdom
// (matches this app's convention). `../../api` is mocked wholesale since the
// real client uses `import.meta`, incompatible with Jest's node environment.
// Interactive state (edit/save/delete/add/expand) lives in `useGrandbo`'s
// React Query mutations and component `useState`, not testable without jsdom
// here — the presentational pure helper (`statusTone`) and the synchronous
// first-render (loading) state are what this file actually exercises, same
// scope as the original.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { GrandboPage, statusTone } from './GrandboPage';

jest.mock('../../api', () => ({
  listVisibleMemoryEntries: jest.fn().mockResolvedValue({ entries: [], canAdminister: false }),
  correctMemoryEntry: jest.fn(),
  deleteMemoryEntry: jest.fn(),
  createMemoryEntry: jest.fn(),
  getMemoryEntryCitations: jest.fn().mockResolvedValue([]),
}));

describe('statusTone', () => {
  it('maps each status to the right badge tone', () => {
    expect(statusTone('active')).toBe('success');
    expect(statusTone('conflicted')).toBe('danger');
    expect(statusTone('downgraded')).toBe('warning');
    expect(statusTone('deleted')).toBe('neutral');
  });
});

describe('GrandboPage', () => {
  it('renders the loading skeleton on first render, before the query resolves', () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <GrandboPage slug="acme" />
      </QueryClientProvider>,
    );
    // SkeletonLines renders aria-hidden bars, not the "Grandbo" heading —
    // confirms the page defers to the loading state rather than rendering
    // stale/empty content before the first fetch completes.
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('Company second brain');
  });
});
