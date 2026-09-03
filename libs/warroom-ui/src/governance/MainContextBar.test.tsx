// MainContextBar.test.tsx — the one line the canvas keeps (operator direction
// 2026-09-03: the full view lives on the Context tab).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api/governance');
jest.mock('../api/admission');
jest.mock('../api/vetting');
jest.mock('./useGovernance', () => ({
  ...jest.requireActual('./useGovernance'),
  useGovernance: jest.fn(),
}));
jest.mock('../navigation', () => ({
  href: { context: (slug: string, incident: string) => `/?context=1&slug=${slug}&incident=${incident}` },
  handleLinkClick: jest.fn(),
}));

import { useGovernance } from './useGovernance';
import { MainContextBar } from './MainContextBar';
import { markerFor } from './seen';
import { NOW, view } from './fixtures';

const mocked = useGovernance as jest.MockedFunction<typeof useGovernance>;

function render(props: Partial<React.ComponentProps<typeof MainContextBar>> = {}): string {
  const qc = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MainContextBar slug="acme" incident="inc-41" now={NOW} initialSeen={markerFor(view)} {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocked.mockReturnValue({ view, isLoading: false, error: null } as never);
});

describe('<MainContextBar>', () => {
  it('is one line: counts, waiting badge, gate, and a link to the Context tab', () => {
    const html = render();
    expect(html).toContain('data-testid="main-context-bar"');
    expect(html).toContain('2 in context · 2 waiting · 1 removed · changed 10m ago');
    expect(html).toContain('2 waiting');
    expect(html).toContain('gate on');
    expect(html).toContain('href="/?context=1&amp;slug=acme&amp;incident=inc-41"');
    expect(html).toContain('Open Context →');
    expect(html).not.toContain('data-item=');
    expect(html).not.toContain('data-testid="main-context-notice"');
  });

  it('shows a notice when something changed since the viewer last opened the Context tab', () => {
    const html = render({ initialSeen: { changeSeq: 0, waitingKeys: [] } });
    expect(html).toContain('data-testid="main-context-notice"');
    expect(html).toContain('waiting for a vote');
  });

  it('degrades to a loading or error line', () => {
    mocked.mockReturnValue({ view: undefined, isLoading: true, error: null } as never);
    expect(render()).toContain('loading…');
    mocked.mockReturnValue({ view: undefined, isLoading: false, error: new Error('boom') } as never);
    expect(render()).toContain('could not load: boom');
  });
});
