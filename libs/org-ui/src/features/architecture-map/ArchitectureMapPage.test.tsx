// ArchitectureMapPage.test.tsx — specs/20260825-architecture-map (epic #2027,
// T039/T040). Mirrors GrandboPage.test.tsx's own scope and reasoning exactly
// (see that file's header comment): Jest, renderToStaticMarkup, no jsdom —
// '../../api' is mocked wholesale since the real client uses `import.meta`,
// incompatible with Jest's node environment. Interactive state (edit/upload/
// correct/resolve) lives in React Query mutations and component `useState`,
// not testable without jsdom here — a first-render (loading) smoke render and
// the synchronous pure helper (`confidenceTone`) are what this file exercises.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArchitectureMapPage, confidenceTone } from './ArchitectureMapPage';

jest.mock('../../api', () => ({
  getArchitectureMap: jest.fn().mockResolvedValue({ elements: [], relationships: [], conflicts: [] }),
  listArchitectureSources: jest.fn().mockResolvedValue([]),
  getArchitectureSource: jest.fn(),
  uploadArchitectureDoc: jest.fn(),
  deleteArchitectureSource: jest.fn(),
  downloadArchitectureSource: jest.fn(),
  correctArchitectureElement: jest.fn(),
  correctArchitectureRelationship: jest.fn(),
  createArchitectureElement: jest.fn(),
  createArchitectureRelationship: jest.fn(),
  resolveArchitectureConflict: jest.fn(),
  architectureAgeDays: jest.fn().mockReturnValue(0),
  ARCHITECTURE_DOC_ACCEPT: '.md,.pdf',
  MAX_ARCHITECTURE_DOC_BYTES: 5 * 1024 * 1024,
}));

describe('confidenceTone', () => {
  it('maps established to success and everything else to neutral', () => {
    expect(confidenceTone('established')).toBe('success');
    expect(confidenceTone('unconfirmed')).toBe('neutral');
  });
});

describe('ArchitectureMapPage', () => {
  it('renders the page chrome and defers section content to a loading state before the query resolves', () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ArchitectureMapPage slug="acme" isAdmin={false} />
      </QueryClientProvider>,
    );
    expect(html).toContain('Architecture map');
    // SkeletonLines' own aria-hidden bars, not the Map section's real content
    // (an empty-state sentence or an element row) — confirms the Map section
    // itself defers to loading rather than rendering a stale/empty result
    // before the first fetch settles.
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('Nothing on the map yet');
    // Admin-only affordances never render for a member — true here for the
    // uninteresting reason that NOTHING past the loading gate renders yet in
    // a synchronous first pass (see this file's header comment); the real
    // admin-gating behavior is what `isAdmin` is threaded through the page
    // for, and is exercised by the controller's own `@RequirePermission`
    // integration coverage (architecture-map.integration-spec.ts's M3 cases)
    // on the server side that actually enforces it.
    expect(html).not.toContain('Upload document');
  });
});
