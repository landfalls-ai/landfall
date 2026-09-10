// ExclusionNote.test.tsx — 20260826-org-metrics-clarity FR-001/FR-007.
// Pure, synchronous component — no query client, no mocking needed, unlike
// GrandboPage.test.tsx's precedent (which mocks '../../api' because that
// page itself makes a request). renderToStaticMarkup matches this app's
// no-jsdom Jest convention (apps/web/jest.config.ts).
import { renderToStaticMarkup } from 'react-dom/server';
import { ExclusionNote } from './ExclusionNote';

describe('ExclusionNote', () => {
  it('renders nothing when excludedIncidentCount is 0 (Edge Case: no exclusions ever)', () => {
    expect(ExclusionNote({ excludedIncidentCount: 0 })).toBeNull();
  });

  it('states the actual count, not just a generic policy statement (FR-001/S5)', () => {
    const html = renderToStaticMarkup(ExclusionNote({ excludedIncidentCount: 3 })!);
    expect(html).toContain('3 demo/self-monitoring incidents are excluded from these totals.');
  });

  it('uses singular phrasing for exactly one excluded incident', () => {
    const html = renderToStaticMarkup(ExclusionNote({ excludedIncidentCount: 1 })!);
    expect(html).toContain('1 demo/self-monitoring incident is excluded from these totals.');
  });

  it('renders nothing for a defensively-negative count', () => {
    expect(ExclusionNote({ excludedIncidentCount: -1 })).toBeNull();
  });
});
